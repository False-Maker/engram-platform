import { MessageV2 } from "../session/message-v2.js";
import type { SessionID } from "../session/schema.js";
import {
  createPendingShellRuntimeResumeResolver,
  type PendingShellRuntimeResumeResolver,
  type PendingShellRuntimeResumeResolverEntry
} from "./pending-shell-runtime-resume-resolver.js";
import {
  createUnimplementedPendingShellRuntimeResumeHandler,
  type PendingShellRuntimeResumeResult,
  type PendingShellRuntimeResumeHandler
} from "./pending-shell-runtime-resume.js";
import type { LocalShellExecutionProgress } from "./local-shell.js";
import type { PendingShellRuntimeResumeState } from "./pending-shell-runtime-resume-state.js";
import { SessionLocalPendingToolRuntimeResumeHandlerName } from "./pending-tool-runtime-resume-session-local.js";
import {
  buildPendingShellRuntimeHandleDetail,
  buildPendingShellRuntimeStoreMissingDetail,
  buildPendingShellRuntimeStoreResolvedDetail,
  buildPendingShellRuntimeStoreUnresolvedDetail
} from "./execution-copy.js";
import { resolvePendingShellRuntimeResumeState } from "./pending-shell-runtime-resume-state.js";

const CONTINUATION_STRATEGY_METADATA_KEY = "continuation_strategy";
const SESSION_LOCAL_PENDING_SHELL_RUNTIME_PROGRESS_EVENTS = Symbol(
  "session_local_pending_shell_runtime_progress_events"
);

export interface SessionLocalPendingShellRuntimeResumeResolverOptions {
  bashHandler?: PendingShellRuntimeResumeHandler;
  fallbackHandler?: PendingShellRuntimeResumeHandler;
}

export interface SessionLocalPendingShellRuntimeResumeRecord {
  scope: "session_local";
  kind: "shell";
  tool: "bash";
  sessionID: SessionID;
  callID: string;
  command: string;
  shell?: string;
  cwd?: string;
  handler: string;
  source: PendingShellRuntimeResumeState["source"];
  status: PendingShellRuntimeResumeState["status"];
  startedAt?: number;
  completedAt?: number;
  output?: string;
  error?: string;
  exitCode?: number | null;
  signal?: string | null;
  timedOut?: boolean;
  truncated?: boolean;
}

export interface SessionLocalPendingShellRuntimeResumeStore {
  get(callID: string): SessionLocalPendingShellRuntimeResumeRecord | undefined;
  // `set()` is reserved for hydration, seeds, and explicit state replacement that should re-open the callID.
  set(record: SessionLocalPendingShellRuntimeResumeRecord): void;
  // `write()` is reserved for live runtime writeback and must refuse tombstoned callIDs after cleanup.
  write(record: SessionLocalPendingShellRuntimeResumeRecord): boolean;
  // `delete()` tombstones the callID and clears any active execution handle for cleanup.
  delete(callID: string): void;
  getActive(callID: string): SessionLocalPendingShellRuntimeActiveExecution | undefined;
  // `setActive()` must ignore tombstoned callIDs so cleanup cannot resurrect active_execution state.
  setActive(execution: SessionLocalPendingShellRuntimeActiveExecution): void;
  deleteActive(callID: string): void;
}

export interface CreateSessionLocalPendingShellRuntimeResumeRecordInput {
  sessionID: SessionID;
  state: PendingShellRuntimeResumeState;
  startedAt?: number;
  completedAt?: number;
  output?: string;
  error?: string;
  exitCode?: number | null;
  signal?: string | null;
  timedOut?: boolean;
  truncated?: boolean;
}

export interface SessionLocalPendingShellRuntimeActiveExecution {
  scope: "session_local";
  kind: "shell";
  tool: "bash";
  sessionID: SessionID;
  callID: string;
  command: string;
  cwd?: string;
  shell?: string;
  startedAt: number;
  peek(): SessionLocalPendingShellRuntimeActiveExecutionSnapshot;
  updateProgress(progress: LocalShellExecutionProgress): void;
  wait(signal?: AbortSignal): Promise<SessionLocalPendingShellRuntimeResumeRecord>;
}

export interface SessionLocalPendingShellRuntimeActiveExecutionSnapshot {
  scope: "session_local";
  kind: "shell";
  tool: "bash";
  sessionID: SessionID;
  callID: string;
  command: string;
  cwd?: string;
  shell?: string;
  startedAt: number;
  output: string;
  timedOut: boolean;
  truncated: boolean;
  aborted: boolean;
}

export interface SessionLocalPendingShellRuntimeProgressEvent {
  sequence: number;
  category: "status" | "log";
  text: string;
  createdAt: number;
}

export function getSessionLocalPendingShellRuntimeProgressEvents(
  snapshot: SessionLocalPendingShellRuntimeActiveExecutionSnapshot
) {
  const candidate = (snapshot as SessionLocalPendingShellRuntimeActiveExecutionSnapshot & {
    [SESSION_LOCAL_PENDING_SHELL_RUNTIME_PROGRESS_EVENTS]?: unknown;
  })[SESSION_LOCAL_PENDING_SHELL_RUNTIME_PROGRESS_EVENTS];

  return Array.isArray(candidate) ? candidate as SessionLocalPendingShellRuntimeProgressEvent[] : [];
}

export interface CreateSessionLocalPendingShellRuntimeActiveExecutionInput {
  sessionID: SessionID;
  state: PendingShellRuntimeResumeState;
  startedAt: number;
  wait(signal?: AbortSignal): Promise<SessionLocalPendingShellRuntimeResumeRecord>;
}

export interface SessionLocalPendingShellRuntimeResumeHandlerOptions {
  store: SessionLocalPendingShellRuntimeResumeStore;
  now?(): number;
}

export interface InMemorySessionLocalPendingShellRuntimeResumeStoreOptions {
  maxTerminalRecords?: number;
}

export function createSessionLocalPendingShellRuntimeResumeResolver(
  options: SessionLocalPendingShellRuntimeResumeResolverOptions = {}
): PendingShellRuntimeResumeResolver {
  const bashHandler = options.bashHandler ?? createUnimplementedPendingShellRuntimeResumeHandler();
  return createPendingShellRuntimeResumeResolver({
    entries: createSessionLocalPendingShellRuntimeResumeEntries({
      bashHandler
    }),
    fallbackHandler: options.fallbackHandler ?? bashHandler
  });
}

export function createSessionLocalPendingShellRuntimeResumeEntries(input: {
  bashHandler?: PendingShellRuntimeResumeHandler;
} = {}): PendingShellRuntimeResumeResolverEntry[] {
  return [
    {
      name: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
      tool: "bash",
      handler: input.bashHandler ?? createUnimplementedPendingShellRuntimeResumeHandler()
    }
  ];
}

export function createInMemorySessionLocalPendingShellRuntimeResumeStore(
  options: InMemorySessionLocalPendingShellRuntimeResumeStoreOptions = {}
): SessionLocalPendingShellRuntimeResumeStore {
  const records = new Map<string, SessionLocalPendingShellRuntimeResumeRecord>();
  const activeExecutions = new Map<string, SessionLocalPendingShellRuntimeActiveExecution>();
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

export function createSessionLocalPendingShellRuntimeResumeRecord(
  input: CreateSessionLocalPendingShellRuntimeResumeRecordInput
): SessionLocalPendingShellRuntimeResumeRecord {
  return {
    scope: "session_local",
    kind: "shell",
    tool: "bash",
    sessionID: input.sessionID,
    callID: input.state.callID,
    command: input.state.command,
    handler: input.state.handler,
    source: input.state.source,
    status: input.state.status,
    ...(input.state.shell ? { shell: input.state.shell } : {}),
    ...(input.state.cwd ? { cwd: input.state.cwd } : {}),
    ...(input.startedAt !== undefined ? { startedAt: input.startedAt } : {}),
    ...(input.completedAt !== undefined ? { completedAt: input.completedAt } : {}),
    ...(input.output !== undefined ? { output: input.output } : {}),
    ...(input.error !== undefined ? { error: input.error } : {}),
    ...(input.exitCode !== undefined ? { exitCode: input.exitCode } : {}),
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
    ...(input.timedOut !== undefined ? { timedOut: input.timedOut } : {}),
    ...(input.truncated !== undefined ? { truncated: input.truncated } : {})
  };
}

export function createSessionLocalPendingShellRuntimeResumeRecordFromToolPart(
  tool: MessageV2.ToolPart
): SessionLocalPendingShellRuntimeResumeRecord | undefined {
  if (tool.tool !== "bash" || resolveRuntimeResumeContinuationStrategy(tool) !== "runtime_resume") {
    return undefined;
  }

  const state = resolvePendingShellRuntimeResumeState(tool);
  if (!state) {
    return undefined;
  }

  const status = deriveRecordStatus(tool, state);
  if (!status) {
    return undefined;
  }

  return createSessionLocalPendingShellRuntimeResumeRecord({
    sessionID: tool.sessionID,
    state: {
      ...state,
      status
    },
    ...(resolveToolStartedAt(tool) !== undefined ? { startedAt: resolveToolStartedAt(tool) } : {}),
    ...(resolveToolCompletedAt(tool, status) !== undefined ? { completedAt: resolveToolCompletedAt(tool, status) } : {}),
    ...(resolveToolOutput(tool, status) !== undefined ? { output: resolveToolOutput(tool, status) } : {}),
    ...(resolveToolError(tool, status) !== undefined ? { error: resolveToolError(tool, status) } : {}),
    ...(resolveToolExitCode(tool, status) !== undefined ? { exitCode: resolveToolExitCode(tool, status) } : {}),
    ...(resolveToolSignal(tool, status) !== undefined ? { signal: resolveToolSignal(tool, status) } : {}),
    ...(resolveToolTimedOut(tool, status) !== undefined ? { timedOut: resolveToolTimedOut(tool, status) } : {}),
    ...(resolveToolTruncated(tool, status) !== undefined ? { truncated: resolveToolTruncated(tool, status) } : {})
  });
}

export function createSessionLocalPendingShellRuntimeActiveExecution(
  input: CreateSessionLocalPendingShellRuntimeActiveExecutionInput
): SessionLocalPendingShellRuntimeActiveExecution {
  let nextProgressEventSequence = 1;
  const progressEvents: SessionLocalPendingShellRuntimeProgressEvent[] = [];
  const snapshot: SessionLocalPendingShellRuntimeActiveExecutionSnapshot = {
    scope: "session_local",
    kind: "shell",
    tool: "bash",
    sessionID: input.sessionID,
    callID: input.state.callID,
    command: input.state.command,
    startedAt: input.startedAt,
    output: "",
    timedOut: false,
    truncated: false,
    aborted: false,
    ...(input.state.cwd ? { cwd: input.state.cwd } : {}),
    ...(input.state.shell ? { shell: input.state.shell } : {})
  };
  Object.defineProperty(snapshot, SESSION_LOCAL_PENDING_SHELL_RUNTIME_PROGRESS_EVENTS, {
    value: progressEvents,
    enumerable: true,
    configurable: false,
    writable: false
  });

  return {
    scope: snapshot.scope,
    kind: snapshot.kind,
    tool: snapshot.tool,
    sessionID: snapshot.sessionID,
    callID: snapshot.callID,
    command: snapshot.command,
    startedAt: snapshot.startedAt,
    ...(snapshot.cwd ? { cwd: snapshot.cwd } : {}),
    ...(snapshot.shell ? { shell: snapshot.shell } : {}),
    peek() {
      return { ...snapshot };
    },
    updateProgress(progress) {
      const previousOutput = snapshot.output;
      const previousTimedOut = snapshot.timedOut;
      const previousTruncated = snapshot.truncated;
      const previousAborted = snapshot.aborted;
      snapshot.output = progress.output;
      snapshot.timedOut = progress.timedOut;
      snapshot.truncated = progress.truncated;
      snapshot.aborted = progress.aborted;
      snapshot.shell = progress.shell;
      snapshot.cwd = progress.cwd;

      const appendedOutput = resolveShellRuntimeAppendedOutput(previousOutput, progress.output);
      if (appendedOutput) {
        appendShellRuntimeProgressEvent(progressEvents, {
          sequence: nextProgressEventSequence,
          category: "log",
          text: appendedOutput,
          createdAt: Date.now()
        });
        nextProgressEventSequence += 1;
      }

      if (
        (!previousTimedOut && progress.timedOut) ||
        (!previousTruncated && progress.truncated) ||
        (!previousAborted && progress.aborted)
      ) {
        appendShellRuntimeProgressEvent(progressEvents, {
          sequence: nextProgressEventSequence,
          category: "status",
          text: buildShellActiveProgressStatusText(snapshot),
          createdAt: Date.now()
        });
        nextProgressEventSequence += 1;
      }
    },
    wait(signal) {
      return input.wait(signal);
    }
  };
}

function resolveShellRuntimeAppendedOutput(previousOutput: string, nextOutput: string) {
  if (!nextOutput || nextOutput === previousOutput) {
    return "";
  }

  if (nextOutput.startsWith(previousOutput)) {
    return nextOutput.slice(previousOutput.length);
  }

  return nextOutput;
}

function appendShellRuntimeProgressEvent(
  updates: SessionLocalPendingShellRuntimeProgressEvent[],
  event: SessionLocalPendingShellRuntimeProgressEvent
) {
  const next = [...updates, event];
  updates.splice(0, updates.length, ...(next.length > 8 ? next.slice(next.length - 8) : next));
}

function buildShellActiveProgressStatusText(snapshot: SessionLocalPendingShellRuntimeActiveExecutionSnapshot) {
  if (snapshot.aborted) {
    return `Shell command "${snapshot.command}" was aborted while the runtime handle is still settling.`;
  }

  if (snapshot.timedOut) {
    return `Shell command "${snapshot.command}" timed out while the runtime handle is still settling.`;
  }

  if (snapshot.truncated) {
    return `Shell command "${snapshot.command}" is still running and output has been truncated.`;
  }

  return `Shell command "${snapshot.command}" is running.`;
}

export function createSessionLocalPendingShellRuntimeResumeHandler(
  options: SessionLocalPendingShellRuntimeResumeHandlerOptions
): PendingShellRuntimeResumeHandler {
  const now = options.now ?? Date.now;

  return {
    async resume(input) {
      const sessionID = input.item.tool.sessionID;
      const record = resolveSessionLocalShellRuntimeRecord(options.store, sessionID, input.state.callID);
      if (record && isTerminalRecord(record)) {
        return createTerminalRecordResult(record, now);
      }

      const activeExecution = resolveSessionLocalShellRuntimeActiveExecution(
        options.store,
        sessionID,
        input.state.callID
      );
      if (activeExecution) {
        try {
          const record = await activeExecution.wait(input.signal);
          return createTerminalRecordResult(record, now, "active_execution");
        } catch (error) {
          const snapshot = activeExecution.peek();
          if (isAbortError(error)) {
            return {
              summary: buildPendingShellRuntimeHandleDetail("aborted"),
              aborted: true,
              outcome: "error",
              error: `Pending shell command "${snapshot.command}" was aborted while waiting on the session-local shell runtime handle.`,
              shellStateStatus: "aborted",
              runtimeStateStatus: "aborted",
              shellStateBacking: "terminal_record",
              runtimeResolution: "active_execution"
            };
          }

          return {
            summary: buildPendingShellRuntimeHandleDetail("failed"),
            aborted: false,
            outcome: "error",
            error: String(error instanceof Error ? error.message : error),
            shellStateStatus: "error",
            runtimeStateStatus: "error",
            shellStateBacking: "active_execution",
            runtimeResolution: "active_execution"
          };
        }
      }

      if (!record) {
        return {
          summary: buildPendingShellRuntimeStoreMissingDetail(),
          aborted: false,
          outcome: "error",
          error: `No session-local shell runtime record exists for pending shell command "${input.state.command}" (call "${input.state.callID}").`,
          shellStateStatus: "error",
          runtimeStateStatus: "error",
          shellStateBacking: "state_only",
          runtimeResolution: "missing_record"
        };
      }

      return createUnresolvedRunningRecordResult(record);
    }
  };
}

function createTerminalRecordResult(
  record: SessionLocalPendingShellRuntimeResumeRecord,
  now: () => number,
  resolution: "active_execution" | "terminal_record" = "terminal_record"
): PendingShellRuntimeResumeResult {
  switch (record.status) {
    case "completed":
      return {
        summary: buildPendingShellRuntimeStoreResolvedDetail("completed"),
        aborted: false,
        outcome: "completed",
        completedAt: record.completedAt ?? now(),
        output: record.output ?? `Resumed pending shell command "${record.command}" from session-local runtime state.`,
        shellStateStatus: "completed",
        runtimeStateStatus: "completed",
        shellStateBacking: "terminal_record",
        runtimeResolution: resolution
      };
    case "aborted":
      return {
        summary: buildPendingShellRuntimeStoreResolvedDetail("aborted"),
        aborted: true,
        outcome: "error",
        completedAt: record.completedAt ?? now(),
        error: record.error ?? `Pending shell command "${record.command}" was previously aborted.`,
        shellStateStatus: "aborted",
        runtimeStateStatus: "aborted",
        shellStateBacking: "terminal_record",
        runtimeResolution: resolution
      };
    default:
      return {
        summary: buildPendingShellRuntimeStoreResolvedDetail("error"),
        aborted: false,
        outcome: "error",
        completedAt: record.completedAt ?? now(),
        error: record.error ?? `Pending shell command "${record.command}" previously failed inside the session-local runtime store.`,
        shellStateStatus: "error",
        runtimeStateStatus: "completed",
        shellStateBacking: "terminal_record",
        runtimeResolution: resolution
      };
  }
}

function createUnresolvedRunningRecordResult(
  record: SessionLocalPendingShellRuntimeResumeRecord
): PendingShellRuntimeResumeResult {
  const unresolvedStatus = record.status === "pending" ? "pending" : "running";
  return {
    summary: buildPendingShellRuntimeStoreUnresolvedDetail(unresolvedStatus),
    aborted: false,
    outcome: "error",
    error: `Pending shell command "${record.command}" is still ${record.status} in the session-local shell runtime store and could not be safely resumed.`,
    shellStateStatus: "error",
    runtimeStateStatus: "error",
    shellStateBacking: "runtime_record",
    runtimeResolution: record.status === "pending" ? "pending_record" : "running_record"
  };
}

function isTerminalRecord(record: SessionLocalPendingShellRuntimeResumeRecord) {
  return record.status === "completed" || record.status === "error" || record.status === "aborted";
}

function resolveSessionLocalShellRuntimeRecord(
  store: SessionLocalPendingShellRuntimeResumeStore,
  sessionID: SessionID,
  callID: string
) {
  const record = store.get(callID);
  if (!record || record.sessionID !== sessionID) {
    return undefined;
  }

  return record;
}

function resolveSessionLocalShellRuntimeActiveExecution(
  store: SessionLocalPendingShellRuntimeResumeStore,
  sessionID: SessionID,
  callID: string
) {
  const execution = store.getActive(callID);
  if (!execution || execution.sessionID !== sessionID) {
    return undefined;
  }

  return execution;
}

function pruneTerminalRecords(
  records: Map<string, SessionLocalPendingShellRuntimeResumeRecord>,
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

function countTerminalRecords(records: Map<string, SessionLocalPendingShellRuntimeResumeRecord>) {
  let count = 0;
  for (const record of records.values()) {
    if (isTerminalRecord(record)) {
      count += 1;
    }
  }
  return count;
}

function cloneRecord(record: SessionLocalPendingShellRuntimeResumeRecord): SessionLocalPendingShellRuntimeResumeRecord {
  return { ...record };
}

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === "AbortError";
}

function resolveRuntimeResumeContinuationStrategy(tool: MessageV2.ToolPart) {
  const candidate =
    tool.metadata?.[CONTINUATION_STRATEGY_METADATA_KEY] ??
    ("metadata" in tool.state ? tool.state.metadata?.[CONTINUATION_STRATEGY_METADATA_KEY] : undefined);

  return candidate === "runtime_resume" ? candidate : undefined;
}

function deriveRecordStatus(
  tool: MessageV2.ToolPart,
  state: PendingShellRuntimeResumeState
): PendingShellRuntimeResumeState["status"] | undefined {
  if (state.resolution === "missing_record") {
    return undefined;
  }

  if (state.resolution === "pending_record") {
    return "pending";
  }

  if (state.resolution === "running_record") {
    return "running";
  }

  if (state.backing === "terminal_record") {
    if (tool.state.status === "completed") {
      return "completed";
    }

    if (tool.state.status === "error") {
      return state.status === "aborted" ? "aborted" : "error";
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
    case "completed":
    case "error":
      return tool.state.time.start;
    default:
      return undefined;
  }
}

function resolveToolCompletedAt(
  tool: MessageV2.ToolPart,
  status: PendingShellRuntimeResumeState["status"]
) {
  if (status === "pending" || status === "running" || status === "aborted") {
    return tool.state.status === "error" && status === "aborted" ? tool.state.time.end : undefined;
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
  status: PendingShellRuntimeResumeState["status"]
) {
  if (status !== "completed" || tool.state.status !== "completed") {
    return undefined;
  }

  return tool.state.output;
}

function resolveToolError(
  tool: MessageV2.ToolPart,
  status: PendingShellRuntimeResumeState["status"]
) {
  if ((status !== "error" && status !== "aborted") || tool.state.status !== "error") {
    return undefined;
  }

  return tool.state.error;
}

function resolveToolExitCode(
  tool: MessageV2.ToolPart,
  status: PendingShellRuntimeResumeState["status"]
) {
  if (status === "pending" || status === "running") {
    return undefined;
  }

  const candidate = resolveToolStateMetadata(tool)?.exitCode;
  return typeof candidate === "number" || candidate === null ? candidate : undefined;
}

function resolveToolSignal(
  tool: MessageV2.ToolPart,
  status: PendingShellRuntimeResumeState["status"]
) {
  if (status === "pending" || status === "running") {
    return undefined;
  }

  const candidate = resolveToolStateMetadata(tool)?.signal;
  return typeof candidate === "string" || candidate === null ? candidate : undefined;
}

function resolveToolTimedOut(
  tool: MessageV2.ToolPart,
  status: PendingShellRuntimeResumeState["status"]
) {
  if (status === "pending" || status === "running") {
    return undefined;
  }

  const candidate = resolveToolStateMetadata(tool)?.timedOut;
  return typeof candidate === "boolean" ? candidate : undefined;
}

function resolveToolTruncated(
  tool: MessageV2.ToolPart,
  status: PendingShellRuntimeResumeState["status"]
) {
  if (status === "pending" || status === "running") {
    return undefined;
  }

  const candidate = resolveToolStateMetadata(tool)?.truncated;
  return typeof candidate === "boolean" ? candidate : undefined;
}

function resolveToolStateMetadata(tool: MessageV2.ToolPart) {
  return "metadata" in tool.state ? tool.state.metadata : undefined;
}
