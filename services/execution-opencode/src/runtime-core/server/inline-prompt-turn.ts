import { MessageV2 } from "../session/message-v2.js";
import { SessionPrompt } from "../session/prompt.js";
import { Session } from "../session/session.js";
import {
  createErroredPendingToolPart,
  createPendingToolContinuationAdapter,
  resolvePendingToolStartTime,
  type PendingToolContinuationAdapter
} from "./pending-tool-continuation.js";
import { createPendingToolSeed } from "./pending-tool-builder.js";
import {
  buildPendingShellAbortRemainingSummary,
  createAbortedPendingShellToolPart,
  createPendingShellContinuationAdapter,
  type PendingShellContinuationAdapter
} from "./pending-shell-continuation.js";
import {
  buildContinuationResultText,
  buildInlineContinuationReasoningLines,
  buildInlineExecuteReasoningLines,
  buildNoPendingContinuationReasoningText,
  buildPendingContinuationAbortDetail,
  buildPendingContinuationCompletionDetail,
  buildPendingContinuationSummary,
  truncateExecutionText
} from "./execution-copy.js";
import { formatPendingShellRuntimeResumeStateSummary } from "./pending-shell-runtime-resume-state.js";
import type {
  SessionContinuationItem,
  SessionExecutionObserver,
  SessionExecutionPartSeed,
  SessionExecutionResult,
  SessionResolvedModel
} from "./session-execution.js";
import {
  createCompletedToolPartSeed,
  createErroredToolPartSeed,
  createRunningToolPartSeed
} from "./tool-part-seed.js";

export interface InlinePromptTurnInput {
  session: Session.Info;
  agent: string;
  model: SessionResolvedModel;
  parts: SessionPrompt.PartInput[];
  observer?: SessionExecutionObserver;
  signal?: AbortSignal;
  variant?: string;
  system?: string;
  format?: MessageV2.OutputFormat;
  source: "prompt" | "command";
  notes?: string[];
}

export interface InlinePromptContinuationInput {
  session: Session.Info;
  agent: string;
  model: SessionResolvedModel;
  observer?: SessionExecutionObserver;
  signal?: AbortSignal;
  variant?: string;
  system?: string;
  format?: MessageV2.OutputFormat;
  source: "prompt" | "command";
  pending: SessionContinuationItem[];
  pendingToolContinuationAdapter?: PendingToolContinuationAdapter;
  pendingShellContinuationAdapter?: PendingShellContinuationAdapter;
  notes?: string[];
}

const defaultPendingToolContinuationAdapter = createPendingToolContinuationAdapter();
const defaultPendingShellContinuationAdapter = createPendingShellContinuationAdapter({
  pendingToolContinuationAdapter: defaultPendingToolContinuationAdapter
});
const MAX_REASONING_RUNTIME_STATE_ITEMS = 4;
const MAX_CONTINUATION_SUMMARY_LINES = 6;
const MAX_CONTINUATION_SUMMARY_CHARS = 240;
const INLINE_PENDING_RUNTIME_TOOL_METADATA_KEY = "inline_pending_runtime_tool";
const SESSION_LOCAL_RUNTIME_PRODUCER_METADATA_KEY = "session_local_runtime_producer";

export async function executeInlinePromptTurn(input: InlinePromptTurnInput): Promise<SessionExecutionResult> {
  const startedAt = Date.now();
  const textParts = input.parts.filter((part) => part.type === "text");
  const fileParts = input.parts.filter((part) => part.type === "file");
  const agentParts = input.parts.filter((part) => part.type === "agent");
  const subtaskParts = input.parts.filter((part) => part.type === "subtask");
  const pendingRuntimeTools = collectInlinePendingRuntimeTools(textParts);
  const sink = createExecutionSink(input.observer);

  await sink.appendPart({
    type: "step-start",
    snapshot: `inline:${input.source}:${input.session.id}`
  });
  const reasoningLines = buildInlineExecuteReasoningLines({
    source: input.source,
    agent: input.agent,
    textPartCount: textParts.length,
    filePartCount: fileParts.length,
    agentPartCount: agentParts.length,
    subtaskPartCount: subtaskParts.length,
    system: input.system,
    format: input.format,
    notes: input.notes
  });
  const preview = textParts
    .map((part) => part.text.trim())
    .filter(Boolean)
    .slice(0, 2)
    .map((text) => truncateExecutionText(text, 240));
  const baseText = [
    `Inline ${input.source} turn completed for agent "${input.agent}".`,
    ...reasoningLines.slice(1),
    ...(preview.length > 0 ? [`Preview:\n${preview.join("\n\n")}`] : [])
  ].join("\n");
  await sink.appendPart({
    type: "reasoning",
    text: reasoningLines.join("\n"),
    time: {
      start: startedAt,
      end: Date.now()
    }
  });
  await executeInlineSubtasks(subtaskParts, startedAt, input.signal, sink.appendPart, sink.replaceToolPart);
  for (const tool of pendingRuntimeTools) {
    await sink.appendPart(tool);
  }
  const text = pendingRuntimeTools.length > 0
    ? [baseText, `Queued pending runtime tool(s): ${pendingRuntimeTools.map((part) => part.tool).join(", ")}.`].join("\n")
    : baseText;
  const textPart: SessionExecutionPartSeed = {
    type: "text",
    text,
    synthetic: true,
    time: {
      start: startedAt,
      end: Date.now()
    }
  };
  await sink.appendPart(textPart);
  const finishPart: SessionExecutionPartSeed = {
    type: "step-finish",
    reason: input.signal?.aborted ? "abort" : pendingRuntimeTools.length > 0 ? "tool-calls" : "stop",
    snapshot: `inline:${input.source}:${input.session.id}`,
    cost: 0,
    tokens: {
      input: 0,
      output: 0,
      reasoning: 0,
      cache: {
        read: 0,
        write: 0
      }
    }
  };
  await sink.appendPart(finishPart);

  return {
    text,
    agent: input.agent,
    model: input.model,
    mode: input.agent,
    finish: input.signal?.aborted ? "abort" : pendingRuntimeTools.length > 0 ? "tool-calls" : "stop",
    variant: input.variant,
    parts: sink.parts
  };
}

export async function continueInlinePromptTurn(
  input: InlinePromptContinuationInput
): Promise<SessionExecutionResult> {
  const startedAt = Date.now();
  const sink = createExecutionSink(input.observer);
  const pendingSubtaskCount = input.pending.filter((item) => item.kind === "subtask").length;
  const pendingShellCount = input.pending.filter((item) => item.kind === "shell").length;
  const pendingToolCount = input.pending.filter((item) => item.kind === "tool").length;
  const pendingShellRuntimeStates = input.pending
    .filter((item): item is Extract<SessionContinuationItem, { kind: "shell" }> => item.kind === "shell")
    .map((item) => formatPendingShellRuntimeResumeStateSummary(item.resumeState));

  await sink.appendPart({
    type: "step-start",
    snapshot: `inline:${input.source}:${input.session.id}:resume`
  });

  const reasoningLines = buildInlineContinuationReasoningLines({
    source: input.source,
    agent: input.agent,
    system: input.system,
    format: input.format,
    pendingSubtaskCount,
    pendingShellCount,
    pendingShellRuntimeStates,
    pendingToolCount,
    notes: input.notes,
    maxRuntimeStateItems: MAX_REASONING_RUNTIME_STATE_ITEMS
  });

  await sink.appendPart({
    type: "reasoning",
    text: reasoningLines.join("\n"),
    time: {
      start: startedAt,
      end: Date.now()
    }
  });

  const summaries = await continuePendingItems(
    {
      pending: input.pending,
      startedAt,
      signal: input.signal,
      pendingToolContinuationAdapter: input.pendingToolContinuationAdapter ?? defaultPendingToolContinuationAdapter,
      pendingShellContinuationAdapter: input.pendingShellContinuationAdapter ?? defaultPendingShellContinuationAdapter
    },
    sink.replaceToolPart,
    sink.appendPart
  );
  const finish = input.signal?.aborted ? "abort" : summaries.hasPending ? "tool-calls" : "stop";

  const text = buildContinuationResultText({
    source: input.source,
    agent: input.agent,
    summaries: summaries.values,
    maxLines: MAX_CONTINUATION_SUMMARY_LINES,
    maxChars: MAX_CONTINUATION_SUMMARY_CHARS
  });

  await sink.appendPart({
    type: "text",
    text,
    synthetic: true,
    time: {
      start: startedAt,
      end: Date.now()
    }
  });

  await sink.appendPart({
    type: "step-finish",
    reason: finish,
    snapshot: `inline:${input.source}:${input.session.id}:resume`,
    cost: 0,
    tokens: {
      input: 0,
      output: 0,
      reasoning: 0,
      cache: {
        read: 0,
        write: 0
      }
    }
  });

  return {
    text,
    agent: input.agent,
    model: input.model,
    mode: input.agent,
    finish,
    variant: input.variant,
    parts: sink.parts
  };
}

async function executeInlineSubtasks(
  subtasks: Extract<SessionPrompt.PartInput, { type: "subtask" }>[],
  startedAt: number,
  signal: AbortSignal | undefined,
  appendPart: (part: SessionExecutionPartSeed) => Promise<void>,
  replaceToolPart: (
    callID: string,
    part: Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">
  ) => Promise<void>
): Promise<void> {
  for (const subtask of subtasks) {
    const callID = createCallID();
    const runningPart = createRunningTaskToolPart(subtask, callID, startedAt);
    await appendPart(runningPart);

    await pause(15);

    const completedAt = Date.now();
    if (signal?.aborted) {
      await replaceToolPart(callID, createErroredTaskToolPart(subtask, callID, startedAt, completedAt));
      break;
    }
    await replaceToolPart(callID, createCompletedTaskToolPart(subtask, callID, startedAt, completedAt));
  }
}

async function continuePendingItems(
  input: {
    pending: SessionContinuationItem[];
    startedAt: number;
    signal?: AbortSignal;
    pendingToolContinuationAdapter: PendingToolContinuationAdapter;
    pendingShellContinuationAdapter: PendingShellContinuationAdapter;
  },
  replaceToolPart: (
    callID: string,
    part: Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">
  ) => Promise<void>,
  appendPart: (part: SessionExecutionPartSeed) => Promise<void>
) {
  const summaries: string[] = [];
  let hasPending = false;

  for (const [index, item] of input.pending.entries()) {
    const result =
      item.kind === "subtask"
        ? await continuePendingSubtaskItem(item, input.startedAt, input.signal, replaceToolPart)
        : item.kind === "shell"
          ? await continuePendingShellItem(
              item,
              input.startedAt,
              input.signal,
              replaceToolPart,
              input.pendingShellContinuationAdapter
            )
        : await continuePendingToolItem(
            item,
            input.startedAt,
            input.signal,
            replaceToolPart,
            input.pendingToolContinuationAdapter
          );
    summaries.push(result.summary);
    hasPending ||= result.outcome === "continuing";
    if (result.aborted) {
      return {
        values: summaries.concat(
          await abortRemainingPendingItems(
            input.pending.slice(index + 1),
            input.startedAt,
            replaceToolPart
          )
        ),
        hasPending: false
      };
    }
  }

  if (summaries.length === 0) {
    await appendPart({
      type: "reasoning",
      text: buildNoPendingContinuationReasoningText(),
      time: {
        start: input.startedAt,
        end: Date.now()
      }
    });
  }

  return {
    values: summaries,
    hasPending
  };
}

async function abortRemainingPendingItems(
  pending: SessionContinuationItem[],
  startedAt: number,
  replaceToolPart: (
    callID: string,
    part: Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">
  ) => Promise<void>
) {
  const abortedAt = Date.now();
  const summaries: string[] = [];

  for (const item of pending) {
    if (item.kind === "subtask") {
      const callID = item.tool?.callID ?? createCallID();
      const startTime = item.tool?.state.status === "running" ? item.tool.state.time.start : startedAt;
      await replaceToolPart(callID, createErroredTaskToolPart(item.subtask, callID, startTime, abortedAt));
      summaries.push(
        buildPendingContinuationSummary({
          kind: "subtask",
          label: item.subtask.description,
          callID,
          outcome: "error",
          detail: buildPendingContinuationAbortDetail("before_resume_reached_it")
        })
      );
      continue;
    }

    if (item.kind === "shell") {
      await replaceToolPart(item.tool.callID, createAbortedPendingShellToolPart(item, abortedAt));
      summaries.push(buildPendingShellAbortRemainingSummary(item));
      continue;
    }

    await replaceToolPart(
      item.tool.callID,
      createErroredPendingToolPart(
        item.tool,
        resolvePendingToolStartTime(item.tool, startedAt),
        abortedAt,
        item.strategy,
        "abort"
      )
    );
    summaries.push(
      buildPendingContinuationSummary({
        kind: "tool",
        label: item.tool.tool,
        callID: item.tool.callID,
        outcome: "error",
        detail: buildPendingContinuationAbortDetail("before_resume_reached_it")
      })
    );
  }

  return summaries;
}

async function continuePendingSubtaskItem(
  item: Extract<SessionContinuationItem, { kind: "subtask" }>,
  startedAt: number,
  signal: AbortSignal | undefined,
  replaceToolPart: (
    callID: string,
    part: Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">
  ) => Promise<void>
) {
  const callID = item.tool?.callID ?? createCallID();
  const startTime = item.tool?.state.status === "running" ? item.tool.state.time.start : startedAt;

  if (!item.tool || item.tool.state.status === "pending") {
    await replaceToolPart(callID, createRunningTaskToolPart(item.subtask, callID, startTime));
  }

  await pause(15);

  const completedAt = Date.now();
  if (signal?.aborted) {
    await replaceToolPart(callID, createErroredTaskToolPart(item.subtask, callID, startTime, completedAt));
    return {
      summary: buildPendingContinuationSummary({
        kind: "subtask",
        label: item.subtask.description,
        callID,
        outcome: "error",
        detail: buildPendingContinuationAbortDetail("during_resume")
      }),
      aborted: true,
      outcome: "error"
    };
  }

  await replaceToolPart(callID, createCompletedTaskToolPart(item.subtask, callID, startTime, completedAt));
  return {
    summary: buildPendingContinuationSummary({
      kind: "subtask",
      label: item.subtask.description,
      callID,
      outcome: "completed",
      detail: buildPendingContinuationCompletionDetail()
    }),
    aborted: false,
    outcome: "completed"
  };
}

async function continuePendingToolItem(
  item: Extract<SessionContinuationItem, { kind: "tool" }>,
  startedAt: number,
  signal: AbortSignal | undefined,
  replaceToolPart: (
    callID: string,
    part: Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">
  ) => Promise<void>,
  pendingToolContinuationAdapter: PendingToolContinuationAdapter
) {
  return pendingToolContinuationAdapter.continue({
    tool: item.tool,
    strategy: item.strategy,
    startedAt,
    signal,
    replaceToolPart
  });
}

async function continuePendingShellItem(
  item: Extract<SessionContinuationItem, { kind: "shell" }>,
  startedAt: number,
  signal: AbortSignal | undefined,
  replaceToolPart: (
    callID: string,
    part: Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">
  ) => Promise<void>,
  pendingShellContinuationAdapter: PendingShellContinuationAdapter
) {
  return pendingShellContinuationAdapter.continue({
    item,
    startedAt,
    signal,
    replaceToolPart
  });
}

function createExecutionSink(observer?: SessionExecutionObserver) {
  const parts: SessionExecutionPartSeed[] = [];

  return {
    parts,
    appendPart: async (part: SessionExecutionPartSeed) => {
      parts.push(part);
      await observer?.appendPart(part);
    },
    replaceToolPart: async (
      callID: string,
      part: Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">
    ) => {
      const index = parts.findIndex((item) => item.type === "tool" && item.callID === callID);
      if (index >= 0) {
        parts[index] = part;
      } else {
        parts.push(part);
      }
      await observer?.replaceToolPart(callID, part);
    }
  };
}

function createRunningTaskToolPart(
  subtask: SessionPrompt.SubtaskPartInput,
  callID: string,
  startedAt: number
): Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID"> {
  return createRunningToolPartSeed({
    callID,
    tool: "task",
    toolInput: createTaskToolInput(subtask),
    metadata: {
      subtask: subtask.description
    },
    startedAt
  });
}

function createCompletedTaskToolPart(
  subtask: SessionPrompt.SubtaskPartInput,
  callID: string,
  startedAt: number,
  completedAt: number
): Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID"> {
  return createCompletedToolPartSeed({
    callID,
    tool: "task",
    toolInput: createTaskToolInput(subtask),
    output: createTaskToolOutput(subtask),
    title: `Inline subtask completed: ${subtask.agent}`,
    metadata: {
      subtask: subtask.description
    },
    startedAt,
    completedAt
  });
}

function createErroredTaskToolPart(
  subtask: SessionPrompt.SubtaskPartInput,
  callID: string,
  startedAt: number,
  completedAt: number
): Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID"> {
  return createErroredToolPartSeed({
    callID,
    tool: "task",
    toolInput: createTaskToolInput(subtask),
    error: `Inline subtask for "${subtask.agent}" was aborted.`,
    metadata: {
      subtask: subtask.description
    },
    startedAt,
    completedAt
  });
}

function createTaskToolInput(subtask: SessionPrompt.SubtaskPartInput) {
  return {
    prompt: subtask.prompt,
    description: subtask.description,
    subagent_type: subtask.agent,
    command: subtask.command,
    subtask_part_id: subtask.id
  };
}

function createTaskToolOutput(subtask: SessionPrompt.SubtaskPartInput) {
  return [
    `Subtask agent: ${subtask.agent}`,
    `Description: ${subtask.description}`,
    `Prompt: ${truncateExecutionText(subtask.prompt, 240)}`,
    subtask.command ? `Command: ${subtask.command}` : ""
  ]
    .filter(Boolean)
    .join("\n");
}

function createCallID() {
  return `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function collectInlinePendingRuntimeTools(
  textParts: Extract<SessionPrompt.PartInput, { type: "text" }>[]
): Array<Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">> {
  const tools: Array<Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">> = [];

  for (const part of textParts) {
    const request = parseInlinePendingRuntimeToolRequest(part);
    if (!request) {
      continue;
    }

    const raw = request.raw ?? (part.text.trim() || `inline pending runtime tool "${request.tool}"`);
    tools.push(
      createPendingToolSeed({
        tool: request.tool,
        input: request.input ?? { command: raw },
        raw,
        strategy: "runtime_resume",
        callID: request.callID,
        metadata: {
          source: "inline_prompt_pending_tool",
          ...(request.live && request.tool === "mcp"
            ? { [SESSION_LOCAL_RUNTIME_PRODUCER_METADATA_KEY]: "session_local_mcp" }
            : {})
        }
      })
    );
  }

  return tools;
}

function parseInlinePendingRuntimeToolRequest(
  part: Extract<SessionPrompt.PartInput, { type: "text" }>
): {
  tool: string;
  live?: boolean;
  raw?: string;
  input?: Record<string, unknown>;
  callID?: string;
} | undefined {
  const candidate = part.metadata?.[INLINE_PENDING_RUNTIME_TOOL_METADATA_KEY];
  if (!candidate || typeof candidate !== "object") {
    return undefined;
  }

  const value = candidate as Record<string, unknown>;
  if (typeof value.tool !== "string" || value.tool.trim().length === 0) {
    return undefined;
  }

  return {
    tool: value.tool,
    ...(typeof value.live === "boolean" ? { live: value.live } : {}),
    ...(typeof value.raw === "string" ? { raw: value.raw } : {}),
    ...(typeof value.callID === "string" ? { callID: value.callID } : {}),
    ...(value.input && typeof value.input === "object" ? { input: value.input as Record<string, unknown> } : {})
  };
}

function pause(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}
