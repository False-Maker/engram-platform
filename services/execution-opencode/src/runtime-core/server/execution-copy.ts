import { SessionPrompt } from "../session/prompt.js";
import { MessageV2 } from "../session/message-v2.js";
import { formatPendingShellRuntimeResumeKind } from "./pending-shell-runtime-resume-state.js";
import type { SessionContinuationItem } from "./session-execution.js";

export type PendingContinuationKind = "subtask" | "tool" | "shell";

export interface PendingContinuationSummaryInput {
  kind: PendingContinuationKind;
  label: string;
  outcome: "completed" | "error" | "continuing";
  detail: string;
  callID?: string;
  resolution?: string;
  backing?: string;
  handler?: string;
}

export interface ContinuationResultTextInput {
  source: "prompt" | "command";
  agent: string;
  summaries: string[];
  maxLines: number;
  maxChars: number;
}

export interface InlineExecuteReasoningLinesInput {
  source: "prompt" | "command";
  agent: string;
  textPartCount: number;
  filePartCount: number;
  agentPartCount: number;
  subtaskPartCount: number;
  system?: string;
  format?: MessageV2.OutputFormat;
  notes?: string[];
}

export interface InlineContinuationReasoningLinesInput {
  source: "prompt" | "command";
  agent: string;
  system?: string;
  format?: MessageV2.OutputFormat;
  pendingSubtaskCount: number;
  pendingShellCount: number;
  pendingShellRuntimeStates: string[];
  pendingToolCount: number;
  notes?: string[];
  maxRuntimeStateItems: number;
}

export function truncateExecutionText(
  value: string,
  limit: number,
  options: {
    trim?: boolean;
  } = {}
) {
  const normalized = options.trim ? value.trim() : value;
  if (normalized.length <= limit) {
    return normalized;
  }

  return `${normalized.slice(0, limit)}...`;
}

export function formatCommandInvocation(command: string, argumentsText: string) {
  const trimmedArguments = argumentsText.trim();
  if (trimmedArguments.length === 0) {
    return `/${command}`;
  }

  return `/${command} ${trimmedArguments}`;
}

export function summarizePromptPartInputs(parts: SessionPrompt.PartInput[]) {
  if (parts.length === 0) {
    return "(no parts)";
  }

  return parts
    .map((part) => {
      switch (part.type) {
        case "text": {
          const text = part.text.trim();
          return `text:${text.length > 0 ? text.slice(0, 48) : "(empty)"}`;
        }
        case "file":
          return `file:${part.filename ?? part.url}`;
        case "agent":
          return `agent:${part.name}`;
        case "subtask":
          return `subtask:${part.agent}`;
        default:
          return assertNeverPromptPart(part);
      }
    })
    .join(", ");
}

export function summarizeContinuationList(items: string[], limit: number) {
  if (items.length <= limit) {
    return items.join(", ");
  }

  return `${items.slice(0, limit).join(", ")}, +${items.length - limit} more`;
}

export function buildPendingContinuationSummary(input: PendingContinuationSummaryInput) {
  const detail = normalizeSummaryDetail(input.detail);
  const diagnostics = [
    input.resolution ? `resolution=${input.resolution}` : "",
    `outcome=${input.outcome}`,
    input.backing ? `backing=${input.backing}` : "",
    input.handler ? `handler=${input.handler}` : ""
  ]
    .filter(Boolean)
    .join(" ");
  const prefix = [
    formatPendingContinuationSubject(input.kind, input.label),
    input.callID ? `(call "${input.callID}")` : "",
    diagnostics
  ]
    .filter(Boolean)
    .join(" ");

  return detail ? `${prefix}. ${detail}` : `${prefix}.`;
}

export function buildContinuationResultText(input: ContinuationResultTextInput) {
  const header = `Inline ${input.source} loop resumed for agent "${input.agent}".`;
  if (input.summaries.length === 0) {
    return [header, "No pending tool work remained; finalized the unfinished assistant turn."].join("\n");
  }

  if (input.summaries.length <= input.maxLines) {
    return [header, ...input.summaries].join("\n");
  }

  const compactSummaries = input.summaries.map((summary) => truncateExecutionText(summary, input.maxChars));
  const displayedCount = input.maxLines;
  const displayedSummaries = compactSummaries
    .slice(0, displayedCount)
    .map((summary, index) => `[${index + 1}/${compactSummaries.length}] ${summary}`);

  return [
    header,
    ...displayedSummaries,
    `...${compactSummaries.length - displayedCount} more continuation item(s) folded after ${displayedCount} shown.`
  ].join("\n");
}

export function buildPendingContinuationAbortDetail(
  phase: "during_resume" | "before_resume_reached_it"
) {
  return phase === "during_resume"
    ? "Aborted during resume."
    : "Aborted before resume reached it.";
}

export function buildPendingContinuationCompletionDetail() {
  return "Completed inside the resumed inline loop.";
}

export function buildPendingContinuationSyntheticErrorDetail() {
  return "Marked for synthetic error completion during resume.";
}

export function buildInlineExecuteReasoningLines(input: InlineExecuteReasoningLinesInput) {
  return [
    `Prepared inline ${input.source} turn for agent "${input.agent}".`,
    `Prompt parts: text=${input.textPartCount}, file=${input.filePartCount}, agent=${input.agentPartCount}, subtask=${input.subtaskPartCount}`,
    ...(input.system?.trim() ? [`System prompt attached (${input.system.trim().length} chars).`] : []),
    ...(input.format ? [`Output format requested: ${input.format.type}.`] : []),
    ...(input.subtaskPartCount > 0
      ? [`Inline subtask tool execution processed ${input.subtaskPartCount} task item(s) inside the main repo runtime.`]
      : []),
    ...(input.notes ?? [])
  ];
}

export function buildInlineContinuationReasoningLines(
  input: InlineContinuationReasoningLinesInput
) {
  return [
    `Resumed inline ${input.source} loop for agent "${input.agent}".`,
    ...(input.system?.trim() ? [`System prompt preserved (${input.system.trim().length} chars).`] : []),
    ...(input.format ? [`Output format preserved: ${input.format.type}.`] : []),
    ...(input.pendingSubtaskCount > 0 ? [`Pending subtasks queued: ${input.pendingSubtaskCount}.`] : []),
    ...(input.pendingShellCount > 0 ? [`Pending shell tools queued: ${input.pendingShellCount}.`] : []),
    ...(input.pendingShellRuntimeStates.length > 0
      ? [
          `Pending shell runtime states: ${summarizeContinuationList(
            input.pendingShellRuntimeStates,
            input.maxRuntimeStateItems
          )}.`
        ]
      : []),
    ...(input.pendingToolCount > 0 ? [`Pending non-task tools queued: ${input.pendingToolCount}.`] : []),
    ...(input.notes ?? [])
  ];
}

export function buildPromptExecutionNotes(input: {
  directory: string;
  partsSummary: string;
  toolNames?: string[];
}) {
  return [
    `Directory: ${input.directory}`,
    `Parts: ${input.partsSummary}`,
    ...(input.toolNames && input.toolNames.length > 0 ? [`Tools: ${input.toolNames.join(", ")}`] : [])
  ];
}

export function buildPendingKindsReasoningNote(
  pending: SessionContinuationItem[],
  limit = 4
) {
  const subtaskCount = pending.filter((item) => item.kind === "subtask").length;
  const shellKinds = pending
    .filter((item): item is Extract<SessionContinuationItem, { kind: "shell" }> => item.kind === "shell")
    .map((item) => formatPendingShellRuntimeResumeKind(item.resumeState));
  const toolKinds = pending
    .filter((item): item is Extract<SessionContinuationItem, { kind: "tool" }> => item.kind === "tool")
    .map((item) => item.tool.tool);

  const sections = [
    ...(subtaskCount > 0 ? [`subtasks=${subtaskCount}`] : []),
    ...(shellKinds.length > 0 ? [`shells=${summarizeContinuationList(shellKinds, limit)}`] : []),
    ...(toolKinds.length > 0 ? [`tools=${summarizeContinuationList(toolKinds, limit)}`] : [])
  ];

  return `Pending kinds: ${sections.join("; ")}`;
}

export function buildSessionContinuationNotes(input: {
  source: "prompt" | "command";
  agent: string;
  pending: SessionContinuationItem[];
}) {
  return [
    `Resuming session-local ${input.source} loop for assistant "${input.agent}".`,
    `Pending items: ${input.pending.length}`,
    ...(input.pending.length > 0 ? [buildPendingKindsReasoningNote(input.pending)] : [])
  ];
}

export function buildInlineShellReasoningText(input: {
  agent: string;
  directory: string;
  command: string;
}) {
  return [
    `Prepared inline shell turn for agent "${input.agent}".`,
    `Directory: ${input.directory}`,
    `Command: ${input.command}`
  ].join("\n");
}

export function buildPreparedCommandNotes(input: {
  commandName: string;
  partTypes: string[];
  resolvedSourcePath?: string;
  resolvedName?: string;
  hasShellInterpolation?: boolean;
}) {
  return [
    input.resolvedSourcePath && input.resolvedName
      ? `Resolved /${input.resolvedName} from ${input.resolvedSourcePath}.`
      : `No workspace command markdown was found for /${input.commandName}; using inline fallback prompt parts.`,
    `Parts: ${input.partTypes.join(", ")}`,
    ...(input.hasShellInterpolation
      ? ["Template shell interpolation remains pending; `!` command snippets were left as text."]
      : [])
  ];
}

export function buildInlineInitReasoningText(input: {
  directory: string;
  detected: string;
  agentsStatus: "found" | "missing";
}) {
  return [
    "Prepared inline command turn for /init.",
    `Directory: ${input.directory}`,
    `Detected entries: ${input.detected}`,
    `AGENTS.md status: ${input.agentsStatus}`
  ].join("\n");
}

export function buildInlineInitText(input: {
  directory: string;
  detected: string;
  agentsStatus: "found" | "missing";
}) {
  return [
    `Inline /init inspected ${input.directory}.`,
    `Detected: ${input.detected}`,
    `AGENTS.md: ${input.agentsStatus}`,
    "This path now runs through the main-repo inline controller; upstream command-template resolution is still pending."
  ].join("\n");
}

export function buildInlineShellSummaryText(input: {
  command: string;
  directory: string;
  status: string;
  diffFiles: string[];
}) {
  const diffSummary =
    input.diffFiles.length > 0 ? `Changed files: ${input.diffFiles.join(", ")}` : "";

  return [
    `Inline session.shell ${input.status}.`,
    `Command: ${input.command}`,
    `Directory: ${input.directory}`,
    diffSummary
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildNoPendingContinuationReasoningText() {
  return "No pending tool or subtask remained; the continue-loop skeleton only finalized assistant completion.";
}

export function buildPendingToolRuntimeResumeUnimplementedDetail(label?: string) {
  if (!label) {
    return "Runtime-backed resume is unavailable in this runtime; start a new tool execution instead.";
  }

  return `Matched the ${label} runtime-resume handler, but this runtime cannot safely resume the tool; start a new execution instead.`;
}

export function buildPendingToolRuntimeStoreMissingDetail(label: string) {
  return `Matched the ${label} runtime store, but no tracked runtime record was found.`;
}

export function buildPendingToolRuntimeStoreResolvedDetail(
  label: string,
  outcome: "completed" | "error" | "aborted"
) {
  switch (outcome) {
    case "aborted":
      return `Resolved from the ${label} runtime store as aborted.`;
    case "error":
      return `Resolved from the ${label} runtime store as error.`;
    default:
      return `Resolved from the ${label} runtime store.`;
  }
}

export function buildPendingToolRuntimeStoreUnresolvedDetail(
  label: string,
  status: "pending" | "running"
) {
  return `The ${label} runtime store still reports status "${status}", so the pending tool could not be safely resumed.`;
}

export function buildPendingToolRuntimeHandleActiveDetail(label: string) {
  return `Matched the ${label} runtime handle and kept the tool on the active runtime path.`;
}

export function buildPendingShellRuntimeResumeUnimplementedDetail(label = "session-local shell") {
  return `Matched the ${label} runtime-resume handler, but this runtime cannot safely resume the shell command; start a new execution instead.`;
}

export function buildPendingShellRuntimeHandleDetail(outcome: "aborted" | "failed") {
  return outcome === "aborted"
    ? "Waiting on the session-local shell runtime handle was aborted."
    : "Waiting on the session-local shell runtime handle failed.";
}

export function buildPendingShellRuntimeStoreMissingDetail() {
  return "Matched the session-local shell runtime store, but no tracked shell execution record was found.";
}

export function buildPendingShellRuntimeStoreResolvedDetail(outcome: "completed" | "error" | "aborted") {
  switch (outcome) {
    case "aborted":
      return "Resolved from the session-local shell runtime store as aborted.";
    case "error":
      return "Resolved from the session-local shell runtime store as error.";
    default:
      return "Resolved from the session-local shell runtime store.";
  }
}

export function buildPendingShellRuntimeStoreUnresolvedDetail(status: "pending" | "running") {
  return `The session-local shell runtime store still reports status "${status}", so the pending shell command could not be safely resumed.`;
}

function formatPendingContinuationSubject(kind: PendingContinuationKind, label: string) {
  switch (kind) {
    case "shell":
      return `Pending shell command "${label}"`;
    case "subtask":
      return `Pending subtask "${label}"`;
    default:
      return `Pending tool "${label}"`;
  }
}

function normalizeSummaryDetail(value: string) {
  const normalized = value.trim();
  if (!normalized) {
    return "";
  }

  if (/[.!?]$/.test(normalized)) {
    return normalized;
  }

  return `${normalized}.`;
}

function assertNeverPromptPart(value: never): never {
  throw new Error(`Unsupported prompt part: ${JSON.stringify(value)}`);
}
