import type { SessionID } from "../session/schema.js";
import { MessageV2 } from "../session/message-v2.js";
import {
  createPendingToolRuntimeResumeResolver,
  resolvePendingToolRuntimeResumeHandlerName,
  type PendingToolRuntimeResumeResolver,
  type PendingToolRuntimeResumeResolverEntry
} from "./pending-tool-runtime-resume-resolver.js";
import {
  createUnimplementedPendingToolRuntimeResumeHandler,
  type PendingToolRuntimeResumeHandler,
  type PendingToolRuntimeResumeResult
} from "./pending-tool-runtime-resume.js";
import {
  buildPendingToolRuntimeHandleActiveDetail,
  buildPendingToolRuntimeStoreMissingDetail,
  buildPendingToolRuntimeStoreResolvedDetail,
  buildPendingToolRuntimeStoreUnresolvedDetail
} from "./execution-copy.js";
import type { PendingToolRuntimeResumeState } from "./pending-tool-runtime-resume-metadata.js";

export const SessionLocalPendingToolRuntimeResumeHandlerName = {
  Read: "session_local_read",
  Edit: "session_local_edit",
  Write: "session_local_write",
  Patch: "session_local_patch",
  MultiEdit: "session_local_multiedit",
  Glob: "session_local_glob",
  Grep: "session_local_grep",
  Bash: "session_local_bash",
  Mcp: "session_local_mcp"
} as const;

const SESSION_LOCAL_PENDING_TOOL_RUNTIME_RESUME_HANDLER_BY_TOOL = {
  read: SessionLocalPendingToolRuntimeResumeHandlerName.Read,
  edit: SessionLocalPendingToolRuntimeResumeHandlerName.Edit,
  write: SessionLocalPendingToolRuntimeResumeHandlerName.Write,
  patch: SessionLocalPendingToolRuntimeResumeHandlerName.Patch,
  multiedit: SessionLocalPendingToolRuntimeResumeHandlerName.MultiEdit,
  glob: SessionLocalPendingToolRuntimeResumeHandlerName.Glob,
  grep: SessionLocalPendingToolRuntimeResumeHandlerName.Grep,
  bash: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
  mcp: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp
} as const;

const CONTINUATION_STRATEGY_METADATA_KEY = "continuation_strategy";
const PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY = "runtime_resume_state";
const SESSION_LOCAL_PENDING_TOOL_RUNTIME_PROGRESS_EVENT_SEQUENCE = Symbol(
  "session_local_pending_tool_runtime_progress_event_sequence"
);

type SessionLocalPendingToolRuntimeResumeRecordStatus =
  | "pending"
  | "running"
  | "completed"
  | "error"
  | "aborted";

export interface SessionLocalPendingToolRuntimeResumeRecord {
  scope: "session_local";
  kind: "tool";
  sessionID: SessionID;
  callID: string;
  tool: string;
  handler: string;
  source: PendingToolRuntimeResumeState["source"];
  status: SessionLocalPendingToolRuntimeResumeRecordStatus;
  startedAt?: number;
  completedAt?: number;
  output?: string;
  error?: string;
}

export interface SessionLocalPendingToolRuntimeResumeStore {
  get(callID: string): SessionLocalPendingToolRuntimeResumeRecord | undefined;
  // `set()` is reserved for hydration, seeds, and explicit state replacement that should re-open the callID.
  set(record: SessionLocalPendingToolRuntimeResumeRecord): void;
  // `write()` is reserved for live runtime writeback and must refuse tombstoned callIDs after cleanup.
  write(record: SessionLocalPendingToolRuntimeResumeRecord): boolean;
  // `delete()` tombstones the callID and clears any active execution handle for cleanup.
  delete(callID: string): void;
  getActive(callID: string): SessionLocalPendingToolRuntimeActiveExecution | undefined;
  // `setActive()` must ignore tombstoned callIDs so cleanup cannot resurrect active_execution state.
  setActive(execution: SessionLocalPendingToolRuntimeActiveExecution): void;
  deleteActive(callID: string): void;
}

export interface InMemorySessionLocalPendingToolRuntimeResumeStoreOptions {
  maxTerminalRecords?: number;
}

export interface SessionLocalPendingToolRuntimeResumeResolverOptions {
  store?: SessionLocalPendingToolRuntimeResumeStore;
  fallbackHandler?: PendingToolRuntimeResumeHandler;
  now?(): number;
}

export interface CreateSessionLocalPendingToolRuntimeResumeEntriesOptions {
  store?: SessionLocalPendingToolRuntimeResumeStore;
  now?(): number;
}

export interface CreateSessionLocalPendingToolRuntimeResumeRecordInput {
  sessionID: SessionID;
  tool: MessageV2.ToolPart;
  status: SessionLocalPendingToolRuntimeResumeRecordStatus;
  startedAt?: number;
  completedAt?: number;
  output?: string;
  error?: string;
  handler?: string;
  source?: PendingToolRuntimeResumeState["source"];
}

export interface SessionLocalPendingToolRuntimeResumeHandlerOptions {
  store: SessionLocalPendingToolRuntimeResumeStore;
  label: string;
  now?(): number;
}

export interface SessionLocalPendingToolRuntimeActiveExecution {
  scope: "session_local";
  kind: "tool";
  sessionID: SessionID;
  callID: string;
  tool: string;
  startedAt: number;
  peek(): SessionLocalPendingToolRuntimeActiveExecutionSnapshot;
  updateProgress(progress: SessionLocalPendingToolRuntimeActiveExecutionProgress): void;
  wait(signal?: AbortSignal): Promise<SessionLocalPendingToolRuntimeResumeRecord>;
}

export interface CreateSessionLocalPendingToolRuntimeActiveExecutionInput {
  sessionID: SessionID;
  tool: MessageV2.ToolPart;
  startedAt: number;
  wait(signal?: AbortSignal): Promise<SessionLocalPendingToolRuntimeResumeRecord>;
}

export interface SessionLocalPendingToolRuntimeActiveExecutionSnapshot {
  scope: "session_local";
  kind: "tool";
  sessionID: SessionID;
  callID: string;
  tool: string;
  startedAt: number;
  output: string;
  stage: "starting" | "running";
  updates: SessionLocalPendingToolRuntimeProgressEvent[];
}

export interface SessionLocalPendingToolRuntimeActiveExecutionProgress {
  output: string;
  stage?: SessionLocalPendingToolRuntimeActiveExecutionSnapshot["stage"];
  event?: Omit<SessionLocalPendingToolRuntimeProgressEvent, "createdAt"> & {
    createdAt?: number;
  };
}

export interface SessionLocalPendingToolRuntimeProgressEvent {
  type: "status" | "log";
  text: string;
  createdAt: number;
  stage?: "starting" | "running";
}

export function getSessionLocalPendingToolRuntimeProgressEventSequence(
  event: SessionLocalPendingToolRuntimeProgressEvent
) {
  const candidate = (event as SessionLocalPendingToolRuntimeProgressEvent & {
    [SESSION_LOCAL_PENDING_TOOL_RUNTIME_PROGRESS_EVENT_SEQUENCE]?: unknown;
  })[SESSION_LOCAL_PENDING_TOOL_RUNTIME_PROGRESS_EVENT_SEQUENCE];

  return typeof candidate === "number" ? candidate : undefined;
}

export function createSessionLocalPendingToolRuntimeResumeResolver(
  options: SessionLocalPendingToolRuntimeResumeResolverOptions = {}
): PendingToolRuntimeResumeResolver {
  const store = options.store ?? createInMemorySessionLocalPendingToolRuntimeResumeStore();

  return createPendingToolRuntimeResumeResolver({
    entries: createSessionLocalPendingToolRuntimeResumeEntries({
      store,
      now: options.now
    }),
    fallbackHandler: options.fallbackHandler ?? createUnimplementedPendingToolRuntimeResumeHandler()
  });
}

export function createSessionLocalPendingToolRuntimeResumeEntries(
  options: CreateSessionLocalPendingToolRuntimeResumeEntriesOptions = {}
): PendingToolRuntimeResumeResolverEntry[] {
  const store = options.store ?? createInMemorySessionLocalPendingToolRuntimeResumeStore();

  return [
    createSessionLocalEntry(SessionLocalPendingToolRuntimeResumeHandlerName.Read, "read", "session-local workspace read", store, options.now),
    createSessionLocalEntry(SessionLocalPendingToolRuntimeResumeHandlerName.Edit, "edit", "session-local workspace edit", store, options.now),
    createSessionLocalEntry(SessionLocalPendingToolRuntimeResumeHandlerName.Write, "write", "session-local workspace write", store, options.now),
    createSessionLocalEntry(SessionLocalPendingToolRuntimeResumeHandlerName.Patch, "patch", "session-local workspace patch", store, options.now),
    createSessionLocalEntry(SessionLocalPendingToolRuntimeResumeHandlerName.MultiEdit, "multiedit", "session-local workspace multiedit", store, options.now),
    createSessionLocalEntry(SessionLocalPendingToolRuntimeResumeHandlerName.Glob, "glob", "session-local workspace glob", store, options.now),
    createSessionLocalEntry(SessionLocalPendingToolRuntimeResumeHandlerName.Grep, "grep", "session-local workspace grep", store, options.now),
    createSessionLocalEntry(SessionLocalPendingToolRuntimeResumeHandlerName.Bash, "bash", "session-local shell", store, options.now),
    createSessionLocalEntry(SessionLocalPendingToolRuntimeResumeHandlerName.Mcp, "mcp", "session-local mcp", store, options.now)
  ];
}

export function createInMemorySessionLocalPendingToolRuntimeResumeStore(
  options: InMemorySessionLocalPendingToolRuntimeResumeStoreOptions = {}
): SessionLocalPendingToolRuntimeResumeStore {
  const records = new Map<string, SessionLocalPendingToolRuntimeResumeRecord>();
  const activeExecutions = new Map<string, SessionLocalPendingToolRuntimeActiveExecution>();
  const invalidatedCallIDs = new Set<string>();
  const maxTerminalRecords = options.maxTerminalRecords ?? 128;

  return {
    get(callID) {
      const record = records.get(callID);
      return record ? cloneRecord(record) : undefined;
    },
    set(record) {
      invalidatedCallIDs.delete(record.callID);
      records.delete(record.callID);
      records.set(record.callID, cloneRecord(record));
      pruneTerminalRecords(records, maxTerminalRecords);
    },
    write(record) {
      if (invalidatedCallIDs.has(record.callID)) {
        return false;
      }

      records.delete(record.callID);
      records.set(record.callID, cloneRecord(record));
      pruneTerminalRecords(records, maxTerminalRecords);
      return true;
    },
    delete(callID) {
      invalidatedCallIDs.add(callID);
      records.delete(callID);
      activeExecutions.delete(callID);
    },
    getActive(callID) {
      return activeExecutions.get(callID);
    },
    setActive(execution) {
      if (invalidatedCallIDs.has(execution.callID)) {
        return;
      }
      activeExecutions.set(execution.callID, execution);
    },
    deleteActive(callID) {
      activeExecutions.delete(callID);
    }
  };
}

export function createSessionLocalPendingToolRuntimeResumeRecord(
  input: CreateSessionLocalPendingToolRuntimeResumeRecordInput
): SessionLocalPendingToolRuntimeResumeRecord {
  const runtimeState = resolveSessionLocalPendingToolRuntimeResumeState(input.tool);
  const handler =
    input.handler ??
    runtimeState?.handler ??
    resolvePendingToolRuntimeResumeHandlerName(input.tool) ??
    resolveSessionLocalPendingToolRuntimeResumeHandlerName(input.tool.tool);
  if (!handler) {
    throw new Error(`Unable to resolve session-local runtime handler for pending tool "${input.tool.tool}".`);
  }

  return {
    scope: "session_local",
    kind: "tool",
    sessionID: input.sessionID,
    callID: input.tool.callID,
    tool: input.tool.tool,
    handler,
    source:
      input.source ??
      runtimeState?.source ??
      (resolvePendingToolRuntimeResumeHandlerName(input.tool) ? "metadata" : "session_local_default"),
    status: input.status,
    ...(input.startedAt !== undefined ? { startedAt: input.startedAt } : {}),
    ...(input.completedAt !== undefined ? { completedAt: input.completedAt } : {}),
    ...(input.output !== undefined ? { output: input.output } : {}),
    ...(input.error !== undefined ? { error: input.error } : {})
  };
}

export function createSessionLocalPendingToolRuntimeResumeRecordFromToolPart(
  tool: MessageV2.ToolPart
): SessionLocalPendingToolRuntimeResumeRecord | undefined {
  if (tool.tool === "bash" || resolveRuntimeResumeContinuationStrategy(tool) !== "runtime_resume") {
    return undefined;
  }

  const runtimeState = resolveSessionLocalPendingToolRuntimeResumeState(tool);
  const status = deriveRecordStatus(tool, runtimeState);
  if (!status) {
    return undefined;
  }

  return createSessionLocalPendingToolRuntimeResumeRecord({
    sessionID: tool.sessionID,
    tool,
    status,
    ...(resolveToolStartedAt(tool) !== undefined ? { startedAt: resolveToolStartedAt(tool) } : {}),
    ...(resolveToolCompletedAt(tool, status) !== undefined ? { completedAt: resolveToolCompletedAt(tool, status) } : {}),
    ...(resolveToolOutput(tool, status) !== undefined ? { output: resolveToolOutput(tool, status) } : {}),
    ...(resolveToolError(tool, status) !== undefined ? { error: resolveToolError(tool, status) } : {})
  });
}

export function createSessionLocalPendingToolRuntimeActiveExecution(
  input: CreateSessionLocalPendingToolRuntimeActiveExecutionInput
): SessionLocalPendingToolRuntimeActiveExecution {
  let nextProgressEventSequence = 1;
  const snapshot: SessionLocalPendingToolRuntimeActiveExecutionSnapshot = {
    scope: "session_local",
    kind: "tool",
    sessionID: input.sessionID,
    callID: input.tool.callID,
    tool: input.tool.tool,
    startedAt: input.startedAt,
    output: "",
    stage: "starting",
    updates: []
  };

  return {
    scope: snapshot.scope,
    kind: snapshot.kind,
    sessionID: snapshot.sessionID,
    callID: snapshot.callID,
    tool: snapshot.tool,
    startedAt: snapshot.startedAt,
    peek() {
      return { ...snapshot };
    },
    updateProgress(progress) {
      snapshot.output = progress.output;
      snapshot.stage = progress.stage ?? snapshot.stage;
      if (progress.event) {
        snapshot.updates = appendProgressEvent(snapshot.updates, {
          ...progress.event,
          ...(progress.event.stage === undefined && progress.stage ? { stage: progress.stage } : {}),
          createdAt: progress.event.createdAt ?? Date.now()
        }, nextProgressEventSequence);
        nextProgressEventSequence += 1;
      }
    },
    wait(signal) {
      return input.wait(signal);
    }
  };
}

function annotateProgressEventSequence(
  event: SessionLocalPendingToolRuntimeProgressEvent,
  sequence: number
) {
  Object.defineProperty(event, SESSION_LOCAL_PENDING_TOOL_RUNTIME_PROGRESS_EVENT_SEQUENCE, {
    value: sequence,
    enumerable: false,
    configurable: false,
    writable: false
  });
  return event;
}

function appendProgressEvent(
  updates: SessionLocalPendingToolRuntimeProgressEvent[],
  event: SessionLocalPendingToolRuntimeProgressEvent,
  sequence: number
) {
  const next = [...updates, annotateProgressEventSequence(event, sequence)];
  return next.length > 8 ? next.slice(next.length - 8) : next;
}

export function createSessionLocalPendingToolRuntimeResumeHandler(
  options: SessionLocalPendingToolRuntimeResumeHandlerOptions
): PendingToolRuntimeResumeHandler {
  const now = options.now ?? Date.now;

  return {
    async resume(input) {
      const record = resolveSessionLocalPendingToolRuntimeResumeRecord(
        options.store,
        input.tool.sessionID,
        input.tool.callID
      );
      const activeExecution = resolveSessionLocalPendingToolRuntimeActiveExecution(
        options.store,
        input.tool.sessionID,
        input.tool.callID
      );
      if (!record) {
        if (activeExecution) {
          return createActiveExecutionResult(activeExecution, options.label);
        }
        return {
          summary: buildPendingToolRuntimeStoreMissingDetail(options.label),
          aborted: false,
          outcome: "error",
          error: `No session-local runtime record exists for pending tool "${input.tool.tool}" (call "${input.tool.callID}").`,
          runtimeStateStatus: "error",
          runtimeStateBacking: "state_only",
          runtimeResolution: "missing_record"
        };
      }

      if (isTerminalRecord(record)) {
        return createTerminalRecordResult(record, options.label, now);
      }

      if (activeExecution) {
        return createActiveExecutionResult(activeExecution, options.label);
      }

      return createUnresolvedRecordResult(record, options.label);
    }
  };
}

export function resolveSessionLocalPendingToolRuntimeResumeHandlerName(tool: string) {
  return SESSION_LOCAL_PENDING_TOOL_RUNTIME_RESUME_HANDLER_BY_TOOL[
    tool as keyof typeof SESSION_LOCAL_PENDING_TOOL_RUNTIME_RESUME_HANDLER_BY_TOOL
  ];
}

function createSessionLocalEntry(
  name: string,
  tool: string,
  label: string,
  store: SessionLocalPendingToolRuntimeResumeStore,
  now?: () => number
): PendingToolRuntimeResumeResolverEntry {
  return {
    name,
    tool,
    handler: createSessionLocalPendingToolRuntimeResumeHandler({
      store,
      label,
      now
    })
  };
}

function createTerminalRecordResult(
  record: SessionLocalPendingToolRuntimeResumeRecord,
  label: string,
  now: () => number,
  resolution: "active_execution" | "terminal_record" = "terminal_record"
): PendingToolRuntimeResumeResult {
  switch (record.status) {
    case "completed":
      return {
        summary: buildPendingToolRuntimeStoreResolvedDetail(label, "completed"),
        aborted: false,
        outcome: "completed",
        completedAt: record.completedAt ?? now(),
        output: record.output ?? `Resumed pending inline tool "${record.tool}" from session-local runtime state.`,
        runtimeStateStatus: "completed",
        runtimeStateBacking: "terminal_record",
        runtimeResolution: resolution
      };
    case "aborted":
      return {
        summary: buildPendingToolRuntimeStoreResolvedDetail(label, "aborted"),
        aborted: true,
        outcome: "error",
        completedAt: record.completedAt ?? now(),
        error: record.error ?? `Pending inline tool "${record.tool}" was previously aborted.`,
        runtimeStateStatus: "aborted",
        runtimeStateBacking: "terminal_record",
        runtimeResolution: resolution
      };
    default:
      return {
        summary: buildPendingToolRuntimeStoreResolvedDetail(label, "error"),
        aborted: false,
        outcome: "error",
        completedAt: record.completedAt ?? now(),
        error: record.error ?? `Pending inline tool "${record.tool}" previously failed inside the session-local runtime store.`,
        runtimeStateStatus: "completed",
        runtimeStateBacking: "terminal_record",
        runtimeResolution: resolution
      };
  }
}

function createActiveExecutionResult(
  execution: SessionLocalPendingToolRuntimeActiveExecution,
  label: string
): PendingToolRuntimeResumeResult {
  const snapshot = execution.peek();

  return {
    summary: buildPendingToolRuntimeHandleActiveDetail(label),
    aborted: false,
    outcome: "continuing",
    runtimeStateStatus: "continuing",
    runtimeStateBacking: "active_execution",
    runtimeResolution: "active_execution",
    ...(snapshot.output ? { output: snapshot.output } : {})
  };
}

function createUnresolvedRecordResult(
  record: SessionLocalPendingToolRuntimeResumeRecord,
  label: string
): PendingToolRuntimeResumeResult {
  const unresolvedStatus = record.status === "pending" ? "pending" : "running";

  return {
    summary: buildPendingToolRuntimeStoreUnresolvedDetail(label, unresolvedStatus),
    aborted: false,
    outcome: "error",
    error: `Pending inline tool "${record.tool}" is still ${record.status} in the ${label} runtime store and could not be safely resumed.`,
    runtimeStateStatus: "error",
    runtimeStateBacking: "runtime_record",
    runtimeResolution: record.status === "pending" ? "pending_record" : "running_record"
  };
}

function resolveSessionLocalPendingToolRuntimeResumeRecord(
  store: SessionLocalPendingToolRuntimeResumeStore,
  sessionID: SessionID,
  callID: string
) {
  const record = store.get(callID);
  if (!record || record.sessionID !== sessionID) {
    return undefined;
  }

  return record;
}

function resolveSessionLocalPendingToolRuntimeActiveExecution(
  store: SessionLocalPendingToolRuntimeResumeStore,
  sessionID: SessionID,
  callID: string
) {
  const execution = store.getActive(callID);
  if (!execution || execution.sessionID !== sessionID) {
    return undefined;
  }

  return execution;
}

function isTerminalRecord(record: SessionLocalPendingToolRuntimeResumeRecord) {
  return record.status === "completed" || record.status === "error" || record.status === "aborted";
}

function pruneTerminalRecords(
  records: Map<string, SessionLocalPendingToolRuntimeResumeRecord>,
  maxTerminalRecords: number
) {
  if (maxTerminalRecords < 1) {
    for (const [callID, record] of records) {
      if (isTerminalRecord(record)) {
        records.delete(callID);
      }
    }
    return;
  }

  while (countTerminalRecords(records) > maxTerminalRecords) {
    for (const [callID, record] of records) {
      if (isTerminalRecord(record)) {
        records.delete(callID);
        break;
      }
    }
  }
}

function countTerminalRecords(records: Map<string, SessionLocalPendingToolRuntimeResumeRecord>) {
  let count = 0;
  for (const record of records.values()) {
    if (isTerminalRecord(record)) {
      count += 1;
    }
  }
  return count;
}

function cloneRecord(record: SessionLocalPendingToolRuntimeResumeRecord): SessionLocalPendingToolRuntimeResumeRecord {
  return { ...record };
}

function resolveRuntimeResumeContinuationStrategy(tool: MessageV2.ToolPart) {
  const candidate =
    tool.metadata?.[CONTINUATION_STRATEGY_METADATA_KEY] ??
    ("metadata" in tool.state ? tool.state.metadata?.[CONTINUATION_STRATEGY_METADATA_KEY] : undefined);

  return candidate === "runtime_resume" ? candidate : undefined;
}

function resolveSessionLocalPendingToolRuntimeResumeState(tool: MessageV2.ToolPart) {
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
    status: value.status,
    ...(
      typeof value.backing === "string" &&
      ["state_only", "active_execution", "runtime_record", "terminal_record"].includes(value.backing)
        ? { backing: value.backing }
        : {}
    ),
    ...(
      typeof value.resolution === "string" &&
      ["active_execution", "terminal_record", "missing_record", "running_record", "pending_record"].includes(value.resolution)
        ? { resolution: value.resolution }
        : {}
    )
  } as {
    scope: "session_local";
    tool: string;
    handler: string;
    source: "metadata" | "session_local_default";
    status: "pending" | "continuing" | "completed" | "error" | "aborted";
    backing?: "state_only" | "active_execution" | "runtime_record" | "terminal_record";
    resolution?: "active_execution" | "terminal_record" | "missing_record" | "running_record" | "pending_record";
  };
}

function deriveRecordStatus(
  tool: MessageV2.ToolPart,
  runtimeState?: ReturnType<typeof resolveSessionLocalPendingToolRuntimeResumeState>
): SessionLocalPendingToolRuntimeResumeRecordStatus | undefined {
  if (runtimeState?.resolution === "missing_record") {
    return undefined;
  }

  if (runtimeState?.resolution === "pending_record") {
    return "pending";
  }

  if (runtimeState?.resolution === "running_record") {
    return "running";
  }

  if (runtimeState?.backing === "terminal_record") {
    if (runtimeState.status === "aborted") {
      return "aborted";
    }

    if (tool.state.status === "completed") {
      return "completed";
    }

    if (tool.state.status === "error") {
      return "error";
    }
  }

  switch (tool.state.status) {
    case "pending":
      return "pending";
    case "running":
      return "running";
    default:
      return undefined;
  }
}

function resolveToolStartedAt(tool: MessageV2.ToolPart) {
  switch (tool.state.status) {
    case "running":
      return tool.state.time.start;
    case "completed":
    case "error":
      return tool.state.time.start;
    default:
      return undefined;
  }
}

function resolveToolCompletedAt(
  tool: MessageV2.ToolPart,
  status: SessionLocalPendingToolRuntimeResumeRecordStatus
) {
  if (status === "pending" || status === "running") {
    return undefined;
  }

  switch (tool.state.status) {
    case "completed":
    case "error":
      return tool.state.time.end;
    default:
      return undefined;
  }
}

function resolveToolOutput(
  tool: MessageV2.ToolPart,
  status: SessionLocalPendingToolRuntimeResumeRecordStatus
) {
  if (status !== "completed" || tool.state.status !== "completed") {
    return undefined;
  }

  return tool.state.output;
}

function resolveToolError(
  tool: MessageV2.ToolPart,
  status: SessionLocalPendingToolRuntimeResumeRecordStatus
) {
  if ((status !== "error" && status !== "aborted") || tool.state.status !== "error") {
    return undefined;
  }

  return tool.state.error;
}
