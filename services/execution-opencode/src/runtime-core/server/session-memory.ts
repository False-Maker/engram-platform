import { Bus } from "../bus/index.js";
import { Command } from "../command/index.js";
import { ProjectID } from "../project/schema.js";
import { ModelID, ProviderID } from "../provider/schema.js";
import { Permission } from "../permission/index.js";
import type { PermissionID } from "../permission/schema.js";
import { Snapshot } from "../snapshot/index.js";
import { NotFoundError } from "../storage/db.js";
import { PartID, MessageID, SessionID } from "../session/schema.js";
import { MessageV2 } from "../session/message-v2.js";
import { SessionPrompt } from "../session/prompt.js";
import { Session } from "../session/session.js";
import { SessionStatus } from "../session/status.js";
import { Todo } from "../session/todo.js";
import {
  createInlineSessionExecutionController,
  type SessionContinuationItem,
  type SessionExecutionController,
  type SessionExecutionPartSeed,
  type SessionExecutionResult,
  type SessionResolvedModel,
  prepareSessionCommandExecution
} from "./session-execution.js";
import { NotImplementedError } from "./error.js";
import {
  createCompletedPendingToolPart,
  createErroredPendingToolPart,
  createRunningPendingToolPart,
  resolvePendingToolContinuationStrategy,
  resolvePendingToolStartTime
} from "./pending-tool-continuation.js";
import {
  PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY,
  resolvePendingToolRuntimeResumeState
} from "./pending-tool-runtime-resume-metadata.js";
import { resolvePendingToolRuntimeResumeHandlerName } from "./pending-tool-runtime-resume-resolver.js";
import {
  PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY,
  buildPendingShellRuntimeResumeState,
  collectPendingShellRuntimeResumeMetadata,
  resolvePendingShellRuntimeResumeState
} from "./pending-shell-runtime-resume-state.js";
import {
  createInMemorySessionLocalPendingShellRuntimeResumeStore,
  createSessionLocalPendingShellRuntimeResumeRecordFromToolPart,
  getSessionLocalPendingShellRuntimeProgressEvents,
  type SessionLocalPendingShellRuntimeActiveExecutionSnapshot,
  type SessionLocalPendingShellRuntimeResumeRecord,
  type SessionLocalPendingShellRuntimeResumeStore
} from "./pending-shell-runtime-resume-session-local.js";
import {
  createInMemorySessionLocalPendingToolRuntimeResumeStore,
  createSessionLocalPendingToolRuntimeActiveExecution,
  createSessionLocalPendingToolRuntimeResumeRecord,
  createSessionLocalPendingToolRuntimeResumeRecordFromToolPart,
  getSessionLocalPendingToolRuntimeProgressEventSequence,
  SessionLocalPendingToolRuntimeResumeHandlerName,
  type SessionLocalPendingToolRuntimeActiveExecution,
  type SessionLocalPendingToolRuntimeResumeRecord,
  type SessionLocalPendingToolRuntimeResumeStore
} from "./pending-tool-runtime-resume-session-local.js";
import type { PermissionRouteService } from "./permission-service.js";
import { SessionRouteContract } from "./session-contract.js";
import { Event } from "./event.js";
import type {
  SessionPendingRuntimeToolEventView,
  SessionPendingRuntimeToolStateView,
  SessionPendingRuntimeToolState,
  SessionRouteContext,
  SessionRouteService
} from "./session-service.js";
import type { SessionShellPendingToolPersistence } from "./shell-pending-tool.js";

interface StoredSessionRecord {
  session: Session.Info;
  messages: MessageV2.WithParts[];
  todos: Todo.Info[];
  status: SessionStatus.Info;
}

interface SessionHistoryScan {
  lastUser?: MessageV2.WithParts & { info: MessageV2.User };
  lastAssistant?: MessageV2.AssistantWithParts;
  lastFinishedAssistant?: MessageV2.AssistantWithParts;
  pendingAssistant?: MessageV2.AssistantWithParts;
  pending: SessionContinuationItem[];
  source: "prompt" | "command";
}

export interface InMemorySessionSeed {
  session: Session.Info;
  messages?: MessageV2.WithParts[];
  todos?: Todo.Info[];
  status?: SessionStatus.Info;
}

export interface ApplyPendingRuntimeToolUpdateInput {
  sessionID: SessionID;
  callID: string;
  status: "running" | "completed" | "error" | "aborted";
  output?: string;
  error?: string;
  completedAt?: number;
}

export interface InMemorySessionRouteServiceOptions {
  defaultDirectory?: string;
  shareBaseUrl?: string;
  version?: string;
  executionController?: SessionExecutionController;
  pendingToolRuntimeResumeStore?: SessionLocalPendingToolRuntimeResumeStore;
  pendingShellRuntimeResumeStore?: SessionLocalPendingShellRuntimeResumeStore;
  shellPendingToolPersistenceMode?: InMemoryShellPendingToolPersistenceMode;
  pendingPermissions?: Permission.Request[];
  seeds?: InMemorySessionSeed[];
}

interface PendingRuntimeProducerTaskHandle {
  controller: AbortController;
  task: Promise<SessionLocalPendingToolRuntimeResumeRecord>;
}

interface PendingRuntimeToolTerminalWriteback {
  source: "runtime_record" | "tool_part";
  record: SessionLocalPendingToolRuntimeResumeRecord;
  requiresToolWriteback: boolean;
}

type RuntimeCleanupReason = "delete_part" | "delete_message" | "revert" | "delete_session";

export const InMemoryShellPendingToolPersistenceMode = {
  AssistantMessage: "assistant_message"
} as const;

export type InMemoryShellPendingToolPersistenceMode =
  (typeof InMemoryShellPendingToolPersistenceMode)[keyof typeof InMemoryShellPendingToolPersistenceMode];

const DEFAULT_PARENT_TITLE_PREFIX = "New session - ";
const DEFAULT_CHILD_TITLE_PREFIX = "Child session - ";
const DEFAULT_VERSION = "engram-internal-session-v1";
const DEFAULT_SHARE_BASE_URL = "https://engram.local";
const DEFAULT_AGENT_NAME = "engram-platform";
const SESSION_LOCAL_RUNTIME_PRODUCER_METADATA_KEY = "session_local_runtime_producer";
const DEFAULT_MODEL = {
  providerID: ProviderID.openai,
  modelID: ModelID.make("gpt-5")
} as const satisfies SessionResolvedModel;

export class InMemorySessionRouteService implements SessionRouteService, PermissionRouteService {
  private readonly records = new Map<SessionID, StoredSessionRecord>();
  private readonly deletedPendingRuntimeQuerySessions = new Map<SessionID, Session.Info>();
  private readonly defaultDirectory: string;
  private readonly executionController: SessionExecutionController;
  private readonly pendingPermissions = new Map<PermissionID, Permission.Request>();
  private readonly backgroundTasks = new Set<Promise<unknown>>();
  private readonly pendingRuntimeProducerTasks = new Map<string, PendingRuntimeProducerTaskHandle>();
  private readonly pendingToolRuntimeResumeStore: SessionLocalPendingToolRuntimeResumeStore;
  private readonly pendingShellRuntimeResumeStore?: SessionLocalPendingShellRuntimeResumeStore;
  private readonly shareBaseUrl: string;
  private readonly shellPendingToolPersistenceMode?: InMemoryShellPendingToolPersistenceMode;
  private readonly version: string;

  constructor(options: InMemorySessionRouteServiceOptions = {}) {
    this.defaultDirectory = options.defaultDirectory ?? ".";
    this.pendingToolRuntimeResumeStore =
      options.pendingToolRuntimeResumeStore ?? createInMemorySessionLocalPendingToolRuntimeResumeStore();
    this.pendingShellRuntimeResumeStore =
      options.pendingShellRuntimeResumeStore ?? createInMemorySessionLocalPendingShellRuntimeResumeStore();
    this.executionController =
      options.executionController ??
      createInlineSessionExecutionController({
        pendingToolRuntimeResumeStore: this.pendingToolRuntimeResumeStore,
        pendingShellRuntimeResumeStore: this.pendingShellRuntimeResumeStore
      });
    this.shareBaseUrl = trimTrailingSlash(options.shareBaseUrl ?? DEFAULT_SHARE_BASE_URL);
    this.shellPendingToolPersistenceMode = options.shellPendingToolPersistenceMode;
    this.version = options.version ?? DEFAULT_VERSION;

    for (const seed of options.seeds ?? []) {
      this.records.set(seed.session.id, {
        session: cloneValue(seed.session),
        messages: cloneValue(sortMessagesAsc(seed.messages ?? [])),
        todos: cloneValue(seed.todos ?? []),
        status: cloneValue(seed.status ?? { type: "idle" })
      });

      hydratePendingToolRuntimeResumeStoreFromMessages(
        this.pendingToolRuntimeResumeStore,
        seed.messages ?? []
      );
      hydratePendingShellRuntimeResumeStoreFromMessages(
        this.pendingShellRuntimeResumeStore,
        seed.messages ?? []
      );
    }

    for (const request of options.pendingPermissions ?? []) {
      this.pendingPermissions.set(request.id, cloneValue(request));
    }
  }

  async listSessions(input: Session.ListInput, context?: SessionRouteContext): Promise<Session.Info[]> {
    const directory = input.directory ?? context?.directory;
    const workspaceID = input.workspaceID ?? context?.workspace;
    const search = input.search?.toLocaleLowerCase();

    return this.sortedRecords()
      .map((record) => record.session)
      .filter((session) => (directory ? session.directory === directory : true))
      .filter((session) => (workspaceID ? session.workspaceID === workspaceID : true))
      .filter((session) => (input.roots ? session.parentID === undefined : true))
      .filter((session) => (input.start !== undefined ? session.time.updated >= input.start : true))
      .filter((session) => (search ? session.title.toLocaleLowerCase().includes(search) : true))
      .slice(0, input.limit ?? Number.POSITIVE_INFINITY)
      .map(cloneValue);
  }

  async getSessionStatus(context?: SessionRouteContext): Promise<Record<string, SessionStatus.Info>> {
    return Object.fromEntries(
      this.filteredRecords(context).map((record) => [record.session.id, cloneValue(record.status)] as const)
    );
  }

  async getSession(sessionID: SessionID, context?: SessionRouteContext): Promise<Session.Info> {
    return cloneValue(this.getRecord(sessionID, context).session);
  }

  async listSessionChildren(sessionID: SessionID, context?: SessionRouteContext): Promise<Session.Info[]> {
    this.getRecord(sessionID, context);
    return this.sortedRecords()
      .filter((record) => record.session.parentID === sessionID)
      .map((record) => cloneValue(record.session));
  }

  async getSessionTodos(sessionID: SessionID, context?: SessionRouteContext): Promise<Todo.Info[]> {
    return cloneValue(this.getRecord(sessionID, context).todos);
  }

  async getPendingRuntimeToolState(
    input: {
      sessionID: SessionID;
      callID: string;
    },
    context?: SessionRouteContext
  ): Promise<SessionPendingRuntimeToolState | undefined> {
    const existingSession = this.records.get(input.sessionID);
    if (existingSession) {
      if (!this.matchesContext(existingSession.session, context)) {
        throw new NotFoundError({
          message: `Session not found: ${input.sessionID}`
        });
      }
    } else {
      const deletedSession = this.deletedPendingRuntimeQuerySessions.get(input.sessionID);
      if (!deletedSession || !this.matchesContext(deletedSession, context)) {
        throw new NotFoundError({
          message: `Session not found: ${input.sessionID}`
        });
      }
    }

    const active = this.pendingToolRuntimeResumeStore.getActive(input.callID);
    if (active && active.sessionID === input.sessionID) {
      const snapshot = active.peek();
      return {
        ...snapshot,
        stateKind: "active_execution",
        backing: "active_execution",
        resolution: "active_execution",
        view: buildPendingRuntimeToolStateViewFromActiveSnapshot(snapshot)
      } satisfies SessionPendingRuntimeToolState;
    }

    const record = this.pendingToolRuntimeResumeStore.get(input.callID);
    if (!record || record.sessionID !== input.sessionID) {
      const activeShell = this.pendingShellRuntimeResumeStore?.getActive(input.callID);
      if (activeShell && activeShell.sessionID === input.sessionID) {
        const snapshot = activeShell.peek();
        return {
          ...snapshot,
          stateKind: "active_execution",
          backing: "active_execution",
          resolution: "active_execution",
          view: buildPendingRuntimeToolStateViewFromShellActiveSnapshot(snapshot)
        } satisfies SessionPendingRuntimeToolState;
      }

      const shellRecord = this.pendingShellRuntimeResumeStore?.get(input.callID);
      if (!shellRecord || shellRecord.sessionID !== input.sessionID) {
        return undefined;
      }

      return {
        ...shellRecord,
        stateKind: "runtime_record",
        backing: isTerminalPendingShellRuntimeRecord(shellRecord) ? "terminal_record" : "runtime_record",
        resolution:
          shellRecord.status === "pending"
            ? "pending_record"
            : shellRecord.status === "running"
              ? "running_record"
              : "terminal_record",
        view: buildPendingRuntimeToolStateViewFromShellRecord(shellRecord)
      } satisfies SessionPendingRuntimeToolState;
    }

    return {
      ...record,
      stateKind: "runtime_record",
      backing: isTerminalPendingRuntimeRecord(record) ? "terminal_record" : "runtime_record",
      resolution:
        record.status === "pending"
          ? "pending_record"
          : record.status === "running"
            ? "running_record"
            : "terminal_record",
      view: buildPendingRuntimeToolStateViewFromRecord(record)
    } satisfies SessionPendingRuntimeToolState;
  }

  async createSession(input: Session.CreateInput, context?: SessionRouteContext): Promise<Session.Info> {
    const parent = input?.parentID ? this.getRecord(input.parentID) : undefined;
    const now = Date.now();
    const sessionID = SessionID.descending();
    const title = input?.title ?? createDefaultTitle(Boolean(parent));
    const session: Session.Info = {
      id: sessionID,
      slug: slugify(title) || sessionID,
      projectID: parent?.session.projectID ?? ProjectID.global,
      directory: context?.directory ?? parent?.session.directory ?? this.defaultDirectory,
      title,
      version: this.version,
      time: {
        created: now,
        updated: now
      }
    };

    const workspaceID = input?.workspaceID ?? context?.workspace ?? parent?.session.workspaceID;
    if (workspaceID) {
      session.workspaceID = workspaceID;
    }
    if (input?.parentID) {
      session.parentID = input.parentID;
    }
    if (input?.permission) {
      session.permission = cloneValue(input.permission);
    }

    this.records.set(sessionID, {
      session,
      messages: [],
      todos: [],
      status: { type: "idle" }
    });

    await publishSessionCreated(session);

    return cloneValue(session);
  }

  async deleteSession(sessionID: SessionID, context?: SessionRouteContext): Promise<boolean> {
    const record = this.getRecord(sessionID, context);
    this.deletedPendingRuntimeQuerySessions.set(sessionID, cloneValue(record.session));
    const cleanupEntries = collectRuntimeCleanupEntriesFromMessages(record.messages, "delete_session", {
      queryTombstone: true
    });
    await this.abortActiveShellExecutionsFromMessages(record.session.id, record.messages);
    this.cancelPendingRuntimeToolProducersFromMessages(record.messages);
    cleanupPendingToolRuntimeResumeStoreFromMessages(this.pendingToolRuntimeResumeStore, record.messages);
    cleanupPendingShellRuntimeResumeStoreFromMessages(this.pendingShellRuntimeResumeStore, record.messages);
    record.messages = [];
    await publishRuntimeCleanupEvents(record.session, cleanupEntries);
    await publishSessionDeleted(record.session);
    this.records.delete(sessionID);
    return true;
  }

  async updateSession(
    sessionID: SessionID,
    input: SessionRouteContract.UpdateSessionBody,
    context?: SessionRouteContext
  ): Promise<Session.Info> {
    const record = this.getRecord(sessionID, context);
    const next = cloneValue(record.session);

    if (input.title !== undefined) {
      next.title = input.title;
      next.slug = slugify(input.title) || next.slug;
    }

    if (input.time?.archived !== undefined) {
      next.time.archived = input.time.archived;
    }

    next.time.updated = Date.now();
    record.session = next;
    await publishSessionUpdated(record.session);
    return cloneValue(next);
  }

  async initializeSession(
    sessionID: SessionID,
    input: SessionRouteContract.InitializeBody,
    context?: SessionRouteContext
  ): Promise<boolean> {
    await this.executeCommand(
      sessionID,
      {
        messageID: input.messageID,
        command: Command.Default.INIT,
        arguments: "",
        model: `${input.providerID}/${input.modelID}`
      },
      context
    );

    return true;
  }

  async forkSession(
    sessionID: SessionID,
    input: SessionRouteContract.ForkBody,
    context?: SessionRouteContext
  ): Promise<Session.Info> {
    const source = this.getRecord(sessionID, context);
    const forked = await this.createSession(
      {
        parentID: source.session.id,
        title: getForkedTitle(source.session.title),
        permission: source.session.permission,
        workspaceID: source.session.workspaceID
      },
      {
        directory: source.session.directory,
        workspace: source.session.workspaceID
      }
    );

    const forkRecord = this.getRecord(forked.id);
    forkRecord.messages = cloneMessagesForFork(source.messages, forked.id, input.messageID);
    hydratePendingToolRuntimeResumeStoreFromMessages(this.pendingToolRuntimeResumeStore, forkRecord.messages);
    hydratePendingShellRuntimeResumeStoreFromMessages(this.pendingShellRuntimeResumeStore, forkRecord.messages);
    return cloneValue(forkRecord.session);
  }

  async abortSession(sessionID: SessionID, context?: SessionRouteContext): Promise<boolean> {
    const record = this.getRecord(sessionID, context);
    const aborted = (await this.executionController.abort?.(sessionID)) ?? false;
    const fallbackAborted = aborted ? false : await this.abortPendingAssistantFallback(record);
    record.status = { type: "idle" };
    await publishSessionStatus(record.session, record.status);
    return aborted || fallbackAborted;
  }

  async shareSession(sessionID: SessionID, context?: SessionRouteContext): Promise<Session.Info> {
    const record = this.getRecord(sessionID, context);
    record.session = {
      ...record.session,
      share: {
        url: `${this.shareBaseUrl}/session/${record.session.id}`
      },
      time: {
        ...record.session.time,
        updated: Date.now()
      }
    };
    await publishSessionUpdated(record.session);
    return cloneValue(record.session);
  }

  async diffSession(
    sessionID: SessionID,
    input: SessionRouteContract.DiffQuery,
    context?: SessionRouteContext
  ) {
    const record = this.getRecord(sessionID, context);

    if (!input.messageID) {
      return cloneValue(record.session.summary?.diffs ?? []);
    }

    const message = record.messages.find((item) => item.info.id === input.messageID);
    if (!message) {
      throw new NotFoundError({
        message: `Message not found: ${input.messageID}`
      });
    }

    if (message.info.role === "user") {
      return cloneValue(message.info.summary?.diffs ?? []);
    }

    return cloneValue(record.session.summary?.diffs ?? []);
  }

  async unshareSession(sessionID: SessionID, context?: SessionRouteContext): Promise<Session.Info> {
    const record = this.getRecord(sessionID, context);
    const next = {
      ...record.session,
      time: {
        ...record.session.time,
        updated: Date.now()
      }
    };
    delete next.share;
    record.session = next;
    await publishSessionUpdated(record.session);
    return cloneValue(next);
  }

  async summarizeSession(
    sessionID: SessionID,
    _input: SessionRouteContract.SummarizeBody,
    context?: SessionRouteContext
  ): Promise<boolean> {
    const record = this.getRecord(sessionID, context);

    if (record.session.revert) {
      const cleanupEntries = collectRevertCleanupRuntimeEntries(record);
      await this.abortActiveShellExecutionsForCallIDs(
        record.session.id,
        collectRevertCleanupRemovedToolCallIDs(record)
      );
      applyRevertCleanup(
        record,
        this.pendingToolRuntimeResumeStore,
        this.pendingShellRuntimeResumeStore,
        (callID) => this.cancelPendingRuntimeToolProducer(callID)
      );
      await publishRuntimeCleanupEvents(record.session, cleanupEntries);
    }

    const diffs = collectSummaryDiffs(record.messages);
    record.session = {
      ...record.session,
      summary: buildSummary(diffs),
      time: {
        ...record.session.time,
        updated: Date.now()
      }
    };
    await publishSessionUpdated(record.session);
    await publishSessionDiff(record.session, record.session.summary?.diffs ?? []);

    return true;
  }

  async listMessages(
    sessionID: SessionID,
    query: MessageV2.ListQuery,
    context?: SessionRouteContext,
    requestUrl?: string
  ) {
    const record = this.getRecord(sessionID, context);
    const messages = sortMessagesAsc(record.messages);

    if (MessageV2.shouldListAll(query)) {
      return {
        body: cloneValue(messages)
      };
    }

    const page = pageMessages(messages, query.limit!, query.before);
    return {
      body: cloneValue(page.items),
      headers:
        page.cursor && requestUrl
          ? SessionRouteContract.buildMessagePageHeaders({
              url: requestUrl,
              limit: query.limit!,
              cursor: page.cursor
            })
          : undefined
    };
  }

  async getMessage(input: MessageV2.GetInput, context?: SessionRouteContext): Promise<MessageV2.WithParts> {
    const record = this.getRecord(input.sessionID, context);
    const message = record.messages.find((item) => item.info.id === input.messageID);
    if (!message) {
      throw new NotFoundError({
        message: `Message not found: ${input.messageID}`
      });
    }
    return cloneValue(message);
  }

  async deleteMessage(input: MessageV2.RemoveInput, context?: SessionRouteContext): Promise<boolean> {
    const record = this.getRecord(input.sessionID, context);
    const index = record.messages.findIndex((item) => item.info.id === input.messageID);
    if (index < 0) {
      throw new NotFoundError({
        message: `Message not found: ${input.messageID}`
      });
    }
    const cleanupEntries = collectRuntimeCleanupEntriesFromMessage(record.messages[index], "delete_message");
    await this.abortActiveShellExecutionsFromMessage(record.session.id, record.messages[index]);
    this.cancelPendingRuntimeToolProducersFromMessage(record.messages[index]);
    cleanupPendingToolRuntimeResumeStoreFromMessage(this.pendingToolRuntimeResumeStore, record.messages[index]);
    cleanupPendingShellRuntimeResumeStoreFromMessage(this.pendingShellRuntimeResumeStore, record.messages[index]);
    record.messages.splice(index, 1);
    record.session.time.updated = Date.now();
    await publishRuntimeCleanupEvents(record.session, cleanupEntries);
    await publishMessageRemoved(record.session, input.messageID);
    await publishSessionUpdated(record.session);
    return true;
  }

  async deletePart(input: MessageV2.RemovePartInput, context?: SessionRouteContext): Promise<boolean> {
    const record = this.getRecord(input.sessionID, context);
    const message = record.messages.find((item) => item.info.id === input.messageID);
    if (!message) {
      throw new NotFoundError({
        message: `Message not found: ${input.messageID}`
      });
    }

    const partIndex = message.parts.findIndex((part) => part.id === input.partID);
    if (partIndex < 0) {
      throw new NotFoundError({
        message: `Part not found: ${input.partID}`
      });
    }

    const cleanupEntries = collectRuntimeCleanupEntriesFromPart(message.parts[partIndex], "delete_part");
    await this.abortActiveShellExecutionForPart(record.session.id, message.parts[partIndex]);
    this.cancelPendingRuntimeToolProducerFromPart(message.parts[partIndex]);
    cleanupPendingToolRuntimeResumeStoreFromPart(this.pendingToolRuntimeResumeStore, message.parts[partIndex]);
    cleanupPendingShellRuntimeResumeStoreFromPart(this.pendingShellRuntimeResumeStore, message.parts[partIndex]);
    message.parts.splice(partIndex, 1);
    record.session.time.updated = Date.now();
    await publishRuntimeCleanupEvents(record.session, cleanupEntries);
    await publishPartRemoved(record.session, input.messageID, input.partID);
    await publishSessionUpdated(record.session);
    return true;
  }

  async updatePart(input: MessageV2.UpdatePartInput, context?: SessionRouteContext): Promise<MessageV2.Part> {
    MessageV2.assertPartIdentity(input, {
      sessionID: input.sessionID,
      messageID: input.messageID,
      partID: input.id
    });

    const record = this.getRecord(input.sessionID, context);
    const message = record.messages.find((item) => item.info.id === input.messageID);
    if (!message) {
      throw new NotFoundError({
        message: `Message not found: ${input.messageID}`
      });
    }

    const partIndex = message.parts.findIndex((part) => part.id === input.id);
    if (partIndex < 0) {
      throw new NotFoundError({
        message: `Part not found: ${input.id}`
      });
    }

    const previousPart = message.parts[partIndex];
    const nextPart = cloneValue(input);
    message.parts[partIndex] = nextPart;
    reconcilePendingToolRuntimeResumeStoreWithPartChange(
      this.pendingToolRuntimeResumeStore,
      previousPart,
      nextPart
    );
    reconcilePendingShellRuntimeResumeStoreWithPartChange(
      this.pendingShellRuntimeResumeStore,
      previousPart,
      nextPart
    );
    record.session.time.updated = Date.now();
    await publishPartUpdated(record.session, message.parts[partIndex]!);
    await publishSessionUpdated(record.session);
    return cloneValue(message.parts[partIndex]!);
  }

  async applyPendingRuntimeToolUpdate(
    input: ApplyPendingRuntimeToolUpdateInput,
    context?: SessionRouteContext
  ): Promise<MessageV2.ToolPart> {
    const record = this.getRecord(input.sessionID, context);
    const located = locateAssistantToolPartByCallID(record.messages, input.callID);
    if (!located) {
      throw new NotFoundError({
        message: `Pending runtime tool not found: ${input.callID}`
      });
    }

    const strategy = resolvePendingToolContinuationStrategy(located.tool);
    if (located.tool.tool === "bash" || strategy !== "runtime_resume") {
      throw new NotImplementedError({
        feature: "applyPendingRuntimeToolUpdate",
        message: `Tool "${located.tool.tool}" is not a generic runtime-resume pending tool.`
      });
    }

    const startedAt = resolvePendingToolStartTime(located.tool, located.message.info.time.created);
    const completedAt = input.completedAt ?? Date.now();
    const nextSeed =
      input.status === "running"
        ? createRunningPendingToolPart(located.tool, startedAt, strategy, {
            runtimeResumeMetadata: {
              stateStatus: "continuing",
              backing: "active_execution",
              runtimeResolution: "active_execution"
            }
          })
        : input.status === "completed"
          ? createCompletedPendingToolPart(located.tool, startedAt, completedAt, strategy, {
              output: input.output,
              runtimeResumeMetadata: {
                stateStatus: "completed",
                backing: "terminal_record",
                runtimeResolution: "terminal_record"
              }
            })
          : createErroredPendingToolPart(located.tool, startedAt, completedAt, strategy, input.status === "aborted" ? "abort" : "runtime_resume", {
              error:
                input.error ??
                (input.status === "aborted"
                  ? `Pending inline tool "${located.tool.tool}" was aborted.`
                  : `Pending inline tool "${located.tool.tool}" failed inside applyPendingRuntimeToolUpdate.`),
              runtimeResumeMetadata: {
                stateStatus: input.status === "aborted" ? "aborted" : "completed",
                backing: "terminal_record",
                runtimeResolution: "terminal_record"
              }
            });

    const nextPart = {
      id: located.tool.id,
      sessionID: located.tool.sessionID,
      messageID: located.tool.messageID,
      ...nextSeed
    } satisfies MessageV2.ToolPart;

    located.message.parts[located.partIndex] = nextPart;
    syncPendingToolRuntimeResumeStoreWithToolPart(this.pendingToolRuntimeResumeStore, nextPart, "write", record.session);
    record.session.time.updated = Date.now();
    await publishPartUpdated(record.session, nextPart);
    await publishSessionUpdated(record.session);
    return cloneValue(nextPart);
  }

  async promptSession(
    sessionID: SessionID,
    input: SessionRouteContract.PromptBody,
    context?: SessionRouteContext
  ): Promise<MessageV2.AssistantWithParts> {
    const record = this.getRecord(sessionID, context);
    const agent = input.agent ?? DEFAULT_AGENT_NAME;
    const model = input.model ?? DEFAULT_MODEL;
    return this.runWithBusySession(record, async () => {
      const normalizedInput = normalizePromptBodyParts(input);
      if (isContinuationPromptInput(input)) {
        const scan = scanSessionHistory(record.messages);
        const resumed = await this.resolveContinuationPrompt(record, scan);
        if (resumed) {
          return resumed;
        }
      }

      const userMessage = createPromptUserMessage(record, sessionID, normalizedInput, agent, model);
      await publishStoredMessage(record, userMessage);

      const assistantMessage = await appendAssistantPlaceholder(record, {
        parentID: userMessage.info.id,
        agent,
        model,
        mode: agent,
        variant: input.variant
      });

      const finalized = await executeAssistantTurn(record, assistantMessage, {
        execute: (observer) =>
          this.executionController.prompt({
            session: cloneValue(record.session),
            input: {
              ...normalizedInput,
              sessionID
            },
            agent,
            model,
            observer
          }),
        fallback: {
          agent,
          model
        },
        pendingToolRuntimeResumeStore: this.pendingToolRuntimeResumeStore,
        pendingShellRuntimeResumeStore: this.pendingShellRuntimeResumeStore
      });
      this.schedulePendingRuntimeToolProducers(record, finalized);
      return finalized;
    });
  }

  async promptSessionAsync(
    sessionID: SessionID,
    input: SessionRouteContract.PromptAsyncBody,
    context?: SessionRouteContext
  ): Promise<void> {
    this.getRecord(sessionID, context);

    let task!: Promise<void>;
    task = this.promptSession(sessionID, input, context)
      .then(() => undefined)
      .catch(() => undefined)
      .finally(() => {
        this.backgroundTasks.delete(task);
      });
    this.backgroundTasks.add(task);
  }

  async executeCommand(
    sessionID: SessionID,
    input: SessionRouteContract.CommandBody,
    context?: SessionRouteContext
  ): Promise<MessageV2.AssistantWithParts> {
    const record = this.getRecord(sessionID, context);
    const agent = input.agent ?? DEFAULT_AGENT_NAME;
    const model = resolveCommandModel(input.model);
    return this.runWithBusySession(record, async () => {
      const preparedBase =
        input.command === Command.Default.INIT
          ? undefined
          : await prepareSessionCommandExecution({
              directory: record.session.directory,
              commandName: input.command,
              argumentsText: input.arguments,
              fallbackAgent: agent,
              fallbackModel: model,
              attachments: input.parts
            });
      const prepared = preparedBase ? normalizePreparedCommandExecution(preparedBase) : undefined;
      const commandAgent = prepared?.prompt.agent ?? agent;
      const commandModel = prepared?.prompt.model ?? model;
      const userMessage = createCommandUserMessage(
        record,
        sessionID,
        input,
        commandAgent,
        commandModel,
        prepared?.prompt.parts
      );
      await publishStoredMessage(record, userMessage);

      const assistantMessage = await appendAssistantPlaceholder(record, {
        parentID: userMessage.info.id,
        agent: commandAgent,
        model: commandModel,
        mode: commandAgent,
        variant: input.variant
      });

      const finalized = await executeAssistantTurn(record, assistantMessage, {
        execute: (observer) =>
          this.executionController.command({
            session: cloneValue(record.session),
            input: {
              ...input,
              sessionID
            },
            agent,
            model,
            observer,
            prepared
          }),
        fallback: {
          agent: commandAgent,
          model: commandModel
        },
        onFinalized: async (execution) => {
          if (execution.commandEvent) {
            await publishCommandExecuted(record.session, execution.commandEvent, assistantMessage.info.id);
          }
        },
        pendingToolRuntimeResumeStore: this.pendingToolRuntimeResumeStore,
        pendingShellRuntimeResumeStore: this.pendingShellRuntimeResumeStore
      });
      this.schedulePendingRuntimeToolProducers(record, finalized);
      return finalized;
    });
  }

  async runShell(
    sessionID: SessionID,
    input: SessionRouteContract.ShellBody,
    context?: SessionRouteContext
  ): Promise<MessageV2.Assistant> {
    const record = this.getRecord(sessionID, context);
    const agent = input.agent ?? DEFAULT_AGENT_NAME;
    const model = input.model ?? DEFAULT_MODEL;
    return this.runWithBusySession(record, async () => {
      const userMessage = createShellUserMessage(record, sessionID, input, agent, model);
      await publishStoredMessage(record, userMessage);

      const assistantMessage = await appendAssistantPlaceholder(record, {
        parentID: userMessage.info.id,
        agent,
        model,
        mode: agent
      });

      const finalized = await executeAssistantTurn(record, assistantMessage, {
        execute: (observer) =>
          this.executionController.shell({
            session: cloneValue(record.session),
            input: {
              ...input,
              sessionID
            },
            agent,
            model,
            observer,
            shellPendingToolPersistence:
              this.shellPendingToolPersistenceMode === InMemoryShellPendingToolPersistenceMode.AssistantMessage
                ? createAssistantMessageShellPendingToolPersistence(
                    record,
                    assistantMessage,
                    this.pendingToolRuntimeResumeStore,
                    this.pendingShellRuntimeResumeStore
                  )
                : undefined
          }),
        fallback: {
          agent,
          model
        },
        pendingToolRuntimeResumeStore: this.pendingToolRuntimeResumeStore,
        pendingShellRuntimeResumeStore: this.pendingShellRuntimeResumeStore
      });

      return cloneValue(finalized.info);
    });
  }

  async revertSession(
    sessionID: SessionID,
    input: SessionRouteContract.RevertBody,
    context?: SessionRouteContext
  ): Promise<Session.Info> {
    const record = this.getRecord(sessionID, context);
    const located = locateMessageByID(record.messages, input.messageID);
    if (!located) {
      throw new NotFoundError({
        message: `Message not found: ${input.messageID}`
      });
    }

    if (input.partID && !located.message.parts.some((part) => part.id === input.partID)) {
      throw new NotFoundError({
        message: `Part not found: ${input.partID}`
      });
    }

    const revertMessageID = resolveRevertMessageID(located.message, input.partID);
    const rangeMessages = collectMessagesFromRecord(record.messages, revertMessageID);
    const summary = buildSummary(collectSummaryDiffs(rangeMessages));

    record.session = {
      ...record.session,
      revert: {
        messageID: revertMessageID,
        ...(input.partID ? { partID: input.partID } : {})
      },
      summary,
      time: {
        ...record.session.time,
        updated: Date.now()
      }
    };
    await publishSessionUpdated(record.session);

    return cloneValue(record.session);
  }

  async unrevertSession(sessionID: SessionID, context?: SessionRouteContext): Promise<Session.Info> {
    const record = this.getRecord(sessionID, context);
    if (!record.session.revert) {
      return cloneValue(record.session);
    }

    const next = cloneValue(record.session);
    delete next.revert;
    next.time.updated = Date.now();
    record.session = next;
    await publishSessionUpdated(record.session);
    return cloneValue(next);
  }

  async respondPermission(
    input: {
      sessionID: SessionID;
      permissionID: PermissionID;
      response: Permission.Reply;
    },
    context?: SessionRouteContext
  ): Promise<boolean> {
    const record = this.getRecord(input.sessionID, context);
    const request = this.pendingPermissions.get(input.permissionID);

    if (!request || request.sessionID !== input.sessionID) {
      throw new NotFoundError({
        message: `Permission request not found: ${input.permissionID}`
      });
    }

    this.pendingPermissions.delete(input.permissionID);

    if (input.response === "always") {
      record.session.permission = mergePermissionRules(
        record.session.permission ?? [],
        request.always.map((pattern) => ({
          permission: request.permission,
          pattern,
          action: "allow" as const
        }))
      );
      record.session.time.updated = Date.now();
      await publishSessionUpdated(record.session);
    }

    if (input.response === "reject") {
      for (const [permissionID, pending] of this.pendingPermissions.entries()) {
        if (pending.sessionID === input.sessionID) {
          this.pendingPermissions.delete(permissionID);
        }
      }
    }

    await publishPermissionReplied(record.session, request, input.response);
    return true;
  }

  async listPendingPermissions(context?: SessionRouteContext): Promise<Permission.Request[]> {
    return Array.from(this.pendingPermissions.values())
      .filter((request) => this.matchesPermissionContext(request, context))
      .map(cloneValue);
  }

  async replyToPermission(
    requestID: PermissionID,
    input: {
      reply: Permission.Reply;
      message?: string;
    },
    context?: SessionRouteContext
  ): Promise<boolean> {
    const request = this.pendingPermissions.get(requestID);
    if (!request || !this.matchesPermissionContext(request, context)) {
      throw new NotFoundError({
        message: `Permission request not found: ${requestID}`
      });
    }

    return this.respondPermission(
      {
        sessionID: request.sessionID,
        permissionID: requestID,
        response: input.reply
      },
      context
    );
  }

  private filteredRecords(context?: SessionRouteContext) {
    return this.sortedRecords().filter((record) => this.matchesContext(record.session, context));
  }

  private sortedRecords() {
    return Array.from(this.records.values()).sort(
      (left, right) =>
        right.session.time.updated - left.session.time.updated || compareIdsDesc(left.session.id, right.session.id)
    );
  }

  private getRecord(sessionID: SessionID, context?: SessionRouteContext): StoredSessionRecord {
    const record = this.records.get(sessionID);
    if (!record || !this.matchesContext(record.session, context)) {
      throw new NotFoundError({
        message: `Session not found: ${sessionID}`
      });
    }

    return record;
  }

  private matchesContext(session: Session.Info, context?: SessionRouteContext) {
    if (context?.directory && session.directory !== context.directory) {
      return false;
    }

    if (context?.workspace && session.workspaceID !== context.workspace) {
      return false;
    }

    return true;
  }

  private matchesPermissionContext(request: Permission.Request, context?: SessionRouteContext) {
    const record = this.records.get(request.sessionID);
    if (!record) {
      return false;
    }

    return this.matchesContext(record.session, context);
  }

  private cancelPendingRuntimeToolProducer(callID: string) {
    const activeProducer = this.pendingRuntimeProducerTasks.get(callID);
    if (!activeProducer) {
      return false;
    }

    activeProducer.controller.abort();
    return true;
  }

  private cancelPendingRuntimeToolProducerFromPart(part: MessageV2.Part | undefined) {
    if (!part || part.type !== "tool") {
      return false;
    }

    return this.cancelPendingRuntimeToolProducer(part.callID);
  }

  private cancelPendingRuntimeToolProducersFromMessage(message: MessageV2.WithParts | undefined) {
    if (!message || message.info.role !== "assistant") {
      return;
    }

    for (const part of message.parts) {
      this.cancelPendingRuntimeToolProducerFromPart(part);
    }
  }

  private cancelPendingRuntimeToolProducersFromMessages(messages: MessageV2.WithParts[]) {
    for (const message of messages) {
      this.cancelPendingRuntimeToolProducersFromMessage(message);
    }
  }

  private hasActiveShellExecutionForCallID(sessionID: SessionID, callID: string) {
    const activeShell = this.pendingShellRuntimeResumeStore?.getActive(callID);
    return activeShell?.sessionID === sessionID;
  }

  private async abortActiveShellExecutionsForCallIDs(sessionID: SessionID, callIDs: Iterable<string>) {
    for (const callID of callIDs) {
      if (this.hasActiveShellExecutionForCallID(sessionID, callID)) {
        return (await this.executionController.abort?.(sessionID)) ?? false;
      }
    }

    return false;
  }

  private async abortActiveShellExecutionForPart(sessionID: SessionID, part: MessageV2.Part | undefined) {
    if (!part || part.type !== "tool") {
      return false;
    }

    return this.abortActiveShellExecutionsForCallIDs(sessionID, [part.callID]);
  }

  private async abortActiveShellExecutionsFromMessage(sessionID: SessionID, message: MessageV2.WithParts | undefined) {
    if (!message || message.info.role !== "assistant") {
      return false;
    }

    return this.abortActiveShellExecutionsForCallIDs(
      sessionID,
      message.parts.flatMap((part) => (part.type === "tool" ? [part.callID] : []))
    );
  }

  private async abortActiveShellExecutionsFromMessages(sessionID: SessionID, messages: MessageV2.WithParts[]) {
    return this.abortActiveShellExecutionsForCallIDs(sessionID, collectToolCallIDs(messages));
  }

  private async continuePendingAssistant(
    record: StoredSessionRecord,
    scan: SessionHistoryScan
  ): Promise<MessageV2.AssistantWithParts> {
    const lastUser = scan.lastUser;
    const assistantMessage = scan.pendingAssistant;
    if (!lastUser || !assistantMessage) {
      throw new Error("continuePendingAssistant requires both a last user message and a pending assistant");
    }

    hydratePendingToolRuntimeResumeStoreFromContinuationItems(
      this.pendingToolRuntimeResumeStore,
      scan.pending
    );
    hydratePendingShellRuntimeResumeStoreFromContinuationItems(
      this.pendingShellRuntimeResumeStore,
      scan.pending
    );

    return executeAssistantTurn(record, assistantMessage, {
      execute: (observer) =>
        this.executionController.continue({
          session: cloneValue(record.session),
          history: {
            source: scan.source,
            lastUser: cloneValue(lastUser.info),
            lastAssistant: cloneValue(assistantMessage.info),
            pending: cloneValue(scan.pending)
          },
          observer
        }),
      fallback: {
        agent: assistantMessage.info.agent,
        model: {
          providerID: assistantMessage.info.providerID,
          modelID: assistantMessage.info.modelID
        }
      },
      pendingToolRuntimeResumeStore: this.pendingToolRuntimeResumeStore,
      pendingShellRuntimeResumeStore: this.pendingShellRuntimeResumeStore
    });
  }

  private async resolveContinuationPrompt(
    record: StoredSessionRecord,
    scan: SessionHistoryScan
  ): Promise<MessageV2.AssistantWithParts | undefined> {
    if (scan.pendingAssistant && scan.lastUser) {
      return this.continuePendingAssistant(record, scan);
    }

    if (shouldReturnLastAssistantWithoutNewUser(scan)) {
      return cloneValue(scan.lastAssistant ?? scan.lastFinishedAssistant);
    }
  }

  private async abortPendingAssistantFallback(record: StoredSessionRecord) {
    const scan = scanSessionHistory(record.messages);
    const assistantMessage = scan.pendingAssistant;
    if (!assistantMessage) {
      return false;
    }

    const abortedAt = Date.now();

    for (const item of scan.pending) {
      if (item.kind === "subtask") {
        const part = upsertAssistantToolPart(
          assistantMessage,
          createAbortedSubtaskToolPart(item, assistantMessage, abortedAt)
        );
        await publishPartUpdated(record.session, part);
        continue;
      }

      const part = upsertAssistantToolPart(
        assistantMessage,
        createAbortedPendingToolPart(item.tool, assistantMessage, abortedAt)
      );
      syncPendingToolRuntimeResumeStoreWithToolPart(this.pendingToolRuntimeResumeStore, part);
      syncPendingShellRuntimeResumeStoreWithToolPart(this.pendingShellRuntimeResumeStore, part);
      await publishPartUpdated(record.session, part);
    }

    if (!assistantMessage.parts.some((part) => part.type === "step-finish")) {
      assistantMessage.parts.push(
        createAbortStepFinishPart(assistantMessage.info.sessionID, assistantMessage.info.id, abortedAt, scan.source)
      );
      await publishPartUpdated(record.session, assistantMessage.parts.at(-1)!);
    }

    if (!assistantMessage.parts.some((part) => part.type === "text")) {
      const textPart = createTextPart(
        assistantMessage.info.sessionID,
        assistantMessage.info.id,
        "Execution aborted.",
        assistantMessage.info.time.created,
        abortedAt
      );
      assistantMessage.parts.push(textPart);
      await publishPartUpdated(record.session, textPart);
    }

    assistantMessage.info.finish = "abort";
    assistantMessage.info.time.completed = abortedAt;
    record.session.time.updated = abortedAt;
    await publishMessageUpdated(record.session, assistantMessage);
    await publishSessionUpdated(record.session);
    return true;
  }

  private async runWithBusySession<Result>(record: StoredSessionRecord, execute: () => Promise<Result>): Promise<Result> {
    if (record.status.type === "busy") {
      throw new Session.BusyError(record.session.id);
    }

    record.status = { type: "busy" };
    await publishSessionStatus(record.session, record.status);

    let preserveBusy = false;
    try {
      return await execute();
    } catch (error) {
      if (error instanceof Session.BusyError) {
        preserveBusy = true;
      }
      throw error;
    } finally {
      if (!preserveBusy) {
        record.status = { type: "idle" };
        await publishSessionStatus(record.session, record.status);
      }
    }
  }

  private schedulePendingRuntimeToolProducers(
    record: StoredSessionRecord,
    assistant: MessageV2.AssistantWithParts
  ) {
    for (const tool of getToolParts(assistant)) {
      const producer = resolvePendingRuntimeToolProducer(tool);
      if (!producer || this.pendingRuntimeProducerTasks.has(tool.callID)) {
        continue;
      }

      const controller = new AbortController();
      let activeExecution: SessionLocalPendingToolRuntimeActiveExecution;
      let task!: Promise<SessionLocalPendingToolRuntimeResumeRecord>;
      activeExecution = createSessionLocalPendingToolRuntimeActiveExecution({
        sessionID: record.session.id,
        tool,
        startedAt: Date.now(),
        wait: (signal) => waitForPendingToolRuntimeTerminalRecord(task, signal)
      });
      task = this.runPendingRuntimeToolProducer(record.session.id, tool, producer, {
        signal: controller.signal,
        onProgress(progress) {
          activeExecution.updateProgress(progress);
        }
      });
      const backgroundTask = task
        .catch((error) => {
          if (error instanceof NotFoundError) {
            return;
          }
          throw error;
        })
        .finally(() => {
          const activeProducer = this.pendingRuntimeProducerTasks.get(tool.callID);
          if (activeProducer?.task === task) {
            this.pendingRuntimeProducerTasks.delete(tool.callID);
          }
          this.pendingToolRuntimeResumeStore.deleteActive(tool.callID);
          this.backgroundTasks.delete(backgroundTask);
        });

      this.pendingToolRuntimeResumeStore.setActive(activeExecution);

      this.pendingRuntimeProducerTasks.set(tool.callID, {
        controller,
        task
      });
      this.backgroundTasks.add(backgroundTask);
    }
  }

  private findPendingRuntimeToolPart(sessionID: SessionID, callID: string) {
    const record = this.records.get(sessionID);
    if (!record) {
      return undefined;
    }

    return locateAssistantToolPartByCallID(record.messages, callID);
  }

  private resolvePendingRuntimeToolTerminalWriteback(
    sessionID: SessionID,
    callID: string
  ): PendingRuntimeToolTerminalWriteback | undefined {
    const located = this.findPendingRuntimeToolPart(sessionID, callID);
    const toolPartRecord =
      located?.tool ? createSessionLocalPendingToolRuntimeResumeRecordFromToolPart(located.tool) : undefined;
    if (toolPartRecord && isTerminalPendingRuntimeRecord(toolPartRecord)) {
      return {
        source: "tool_part",
        record: toolPartRecord,
        requiresToolWriteback: false
      };
    }

    const runtimeRecord = this.pendingToolRuntimeResumeStore.get(callID);
    if (!runtimeRecord || runtimeRecord.sessionID !== sessionID || !isTerminalPendingRuntimeRecord(runtimeRecord)) {
      return undefined;
    }

    return {
      source: "runtime_record",
      record: runtimeRecord,
      requiresToolWriteback: true
    };
  }

  private async waitForPendingRuntimeToolTerminalWriteback(
    sessionID: SessionID,
    callID: string,
    signal?: AbortSignal
  ): Promise<PendingRuntimeToolTerminalWriteback> {
    while (true) {
      throwIfAborted(signal);
      const terminal = this.resolvePendingRuntimeToolTerminalWriteback(sessionID, callID);
      if (terminal) {
        return terminal;
      }

      await sleep(25, signal);
    }
  }

  private async runPendingRuntimeToolProducer(
    sessionID: SessionID,
    tool: MessageV2.ToolPart,
    producer: "session_local_mcp",
    hooks: {
      signal?: AbortSignal;
      onProgress?(progress: {
        output: string;
        stage?: "starting" | "running";
        event?: {
          type: "status" | "log";
          text: string;
        };
      }): void;
    } = {}
  ): Promise<SessionLocalPendingToolRuntimeResumeRecord> {
    if (producer !== "session_local_mcp") {
      throw new NotImplementedError({
        feature: "runPendingRuntimeToolProducer",
        message: `Runtime producer "${producer}" is not implemented.`
      });
    }

    const startedAt = Date.now();

    try {
      throwIfAborted(hooks.signal);
      hooks.onProgress?.({
        stage: "starting",
        output: `Starting session-local mcp runtime producer for tool call "${tool.callID}".`,
        event: {
          type: "status",
          text: `starting:${tool.callID}`
        }
      });
      throwIfAborted(hooks.signal);
      await this.applyPendingRuntimeToolUpdate({
        sessionID,
        callID: tool.callID,
        status: "running"
      });
      throwIfAborted(hooks.signal);
      hooks.onProgress?.({
        stage: "running",
        output: `Session-local mcp runtime producer is waiting for terminal writeback on tool call "${tool.callID}".`,
        event: {
          type: "status",
          text: `running:${tool.callID}`
        }
      });
      const terminal = await this.waitForPendingRuntimeToolTerminalWriteback(sessionID, tool.callID, hooks.signal);
      throwIfAborted(hooks.signal);
      hooks.onProgress?.({
        stage: "running",
        output: `Session-local mcp runtime producer observed ${terminal.record.status} terminal writeback from ${terminal.source} for tool call "${tool.callID}".`,
        event: {
          type: "log",
          text: `${terminal.record.status}:${tool.callID}:${terminal.source}`
        }
      });
      if (terminal.requiresToolWriteback) {
        const writebackStatus: "error" | "completed" | "running" | "aborted" =
          terminal.record.status === "error" || terminal.record.status === "completed" || terminal.record.status === "running" || terminal.record.status === "aborted"
            ? terminal.record.status
            : "completed";
        await this.applyPendingRuntimeToolUpdate({
          sessionID,
          callID: tool.callID,
          status: writebackStatus,
          ...(terminal.record.output !== undefined ? { output: terminal.record.output } : {}),
          ...(terminal.record.error !== undefined ? { error: terminal.record.error } : {}),
          ...(terminal.record.completedAt !== undefined ? { completedAt: terminal.record.completedAt } : {})
        });
      }

      const record = this.pendingToolRuntimeResumeStore.get(tool.callID);
      if (record) {
        return record;
      }

      if (terminal.source === "tool_part") {
        return terminal.record;
      }

      if (terminal.requiresToolWriteback) {
        throw new NotFoundError({
          message: `Pending runtime record not found after producer completion: ${tool.callID}`
        });
      }

      return terminal.record;
    } catch (error) {
      if (isAbortError(error)) {
        return createSessionLocalPendingToolRuntimeResumeRecord({
          sessionID,
          tool,
          status: "aborted",
          startedAt,
          completedAt: Date.now(),
          error: `Session-local mcp runtime producer was cancelled during cleanup for pending tool call "${tool.callID}".`
        });
      }

      throw error;
    }
  }
}

export function createInMemorySessionRouteService(options?: InMemorySessionRouteServiceOptions) {
  return new InMemorySessionRouteService(options);
}

async function publishSessionCreated(session: Session.Info) {
  await Bus.publish(
    Session.Event.Created,
    {
      info: cloneValue(session)
    },
    {
      directory: session.directory
    }
  );
}

async function publishSessionUpdated(session: Session.Info) {
  await Bus.publish(
    Session.Event.Updated,
    {
      info: cloneValue(session)
    },
    {
      directory: session.directory
    }
  );
}

async function publishSessionDeleted(session: Session.Info) {
  await Bus.publish(
    Session.Event.Deleted,
    {
      info: cloneValue(session)
    },
    {
      directory: session.directory
    }
  );
}

async function publishSessionDiff(session: Session.Info, diff: Snapshot.FileDiff[]) {
  await Bus.publish(
    Session.Event.Diff,
    {
      sessionID: session.id,
      diff: cloneValue(diff)
    },
    {
      directory: session.directory
    }
  );
}

async function publishSessionStatus(session: Session.Info, status: SessionStatus.Info) {
  await Bus.publish(
    SessionStatus.Event.Status,
    {
      sessionID: session.id,
      status: cloneValue(status)
    },
    {
      directory: session.directory
    }
  );

  if (status.type === "idle") {
    await Bus.publish(
      SessionStatus.Event.Idle,
      {
        sessionID: session.id
      },
      {
        directory: session.directory
      }
    );
  }
}

async function publishCommandExecuted(
  session: Session.Info,
  command: NonNullable<SessionExecutionResult["commandEvent"]>,
  messageID: MessageID
) {
  await Bus.publish(
    Command.Event.Executed,
    {
      name: command.name,
      sessionID: session.id,
      arguments: command.arguments,
      messageID
    },
    {
      directory: session.directory
    }
  );
}

async function publishMessageUpdated(session: Session.Info, message: MessageV2.WithParts) {
  await Bus.publish(
    MessageV2.Event.Updated,
    {
      info: cloneValue(message.info)
    },
    {
      directory: session.directory
    }
  );
}

async function publishMessageParts(session: Session.Info, parts: MessageV2.Part[]) {
  for (const part of parts) {
    await publishPartUpdated(session, part);
  }
}

async function publishMessageRemoved(session: Session.Info, messageID: MessageID) {
  await Bus.publish(
    MessageV2.Event.Removed,
    {
      sessionID: session.id,
      messageID
    },
    {
      directory: session.directory
    }
  );
}

async function publishPartUpdated(session: Session.Info, part: MessageV2.Part) {
  await Bus.publish(
    MessageV2.Event.PartUpdated,
    {
      part: cloneValue(part)
    },
    {
      directory: session.directory
    }
  );
}

async function publishPartRemoved(session: Session.Info, messageID: MessageID, partID: PartID) {
  await Bus.publish(
    MessageV2.Event.PartRemoved,
    {
      sessionID: session.id,
      messageID,
      partID
    },
    {
      directory: session.directory
    }
  );
}

async function publishPermissionReplied(session: Session.Info, request: Permission.Request, reply: Permission.Reply) {
  await Bus.publish(
    Permission.Event.Replied,
    {
      sessionID: request.sessionID,
      requestID: request.id,
      reply
    },
    {
      directory: session.directory
    }
  );
}

interface RuntimeCleanupEventEntry {
  callID: string;
  runtime: "tool" | "shell";
  reason: RuntimeCleanupReason;
  tombstoned: boolean;
  queryTombstone?: boolean;
}

async function publishRuntimeCleanupEvents(session: Session.Info, entries: RuntimeCleanupEventEntry[]) {
  for (const entry of entries) {
    await Bus.publish(
      Event.RuntimeCleanup,
      {
        sessionID: session.id,
        callID: entry.callID,
        runtime: entry.runtime,
        reason: entry.reason,
        tombstoned: entry.tombstoned,
        ...(entry.queryTombstone !== undefined ? { queryTombstone: entry.queryTombstone } : {})
      },
      {
        directory: session.directory
      }
    );
  }
}

function collectRuntimeCleanupEntriesFromMessages(
  messages: MessageV2.WithParts[],
  reason: RuntimeCleanupReason,
  options: {
    queryTombstone?: boolean;
  } = {}
) {
  return messages.flatMap((message) => collectRuntimeCleanupEntriesFromMessage(message, reason, options));
}

function collectRuntimeCleanupEntriesFromMessage(
  message: MessageV2.WithParts | undefined,
  reason: RuntimeCleanupReason,
  options: {
    queryTombstone?: boolean;
  } = {}
) {
  if (!message || message.info.role !== "assistant") {
    return [];
  }

  return message.parts.flatMap((part) => collectRuntimeCleanupEntriesFromPart(part, reason, options));
}

function collectRuntimeCleanupEntriesFromPart(
  part: MessageV2.Part | undefined,
  reason: RuntimeCleanupReason,
  options: {
    queryTombstone?: boolean;
  } = {}
): RuntimeCleanupEventEntry[] {
  if (!part || part.type !== "tool") {
    return [];
  }

  const runtime =
    part.tool === "bash"
      ? "shell"
      : resolvePendingToolContinuationStrategy(part) === "runtime_resume"
        ? "tool"
        : undefined;
  if (!runtime) {
    return [];
  }

  return [
    {
      callID: part.callID,
      runtime,
      reason,
      tombstoned: true,
      ...(options.queryTombstone !== undefined ? { queryTombstone: options.queryTombstone } : {})
    }
  ];
}

function publishRuntimeWriteBlockedEvent(input: {
  sessionID: SessionID;
  callID: string;
  runtime: "tool" | "shell";
  source: "tool_record" | "shell_record";
  directory?: string;
}) {
  void Bus.publish(
    Event.RuntimeWriteBlocked,
    {
      sessionID: input.sessionID,
      callID: input.callID,
      runtime: input.runtime,
      source: input.source,
      reason: "cleanup_tombstone"
    },
    {
      ...(input.directory ? { directory: input.directory } : {})
    }
  );
}

function notImplemented(feature: string) {
  return new NotImplementedError({
    feature,
    message: `${feature} still requires a runtime-backed implementation in engram-platform`
  });
}

function trimTrailingSlash(value: string) {
  return value.endsWith("/") ? value.slice(0, -1) : value;
}

function sleep(ms: number, signal?: AbortSignal) {
  if (!signal) {
    return new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  if (signal.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise<void>((resolve, reject) => {
    const abortHandler = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abortHandler);
      resolve();
    }, ms);

    signal.addEventListener("abort", abortHandler, { once: true });
  });
}

function waitForPendingToolRuntimeTerminalRecord(
  promise: Promise<SessionLocalPendingToolRuntimeResumeRecord>,
  signal?: AbortSignal
) {
  if (!signal) {
    return promise;
  }

  if (signal.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise<SessionLocalPendingToolRuntimeResumeRecord>((resolve, reject) => {
    const abortHandler = () => {
      reject(createAbortError());
    };

    signal.addEventListener("abort", abortHandler, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", abortHandler);
    });
  });
}

function createAbortError() {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === "AbortError";
}

function createDefaultTitle(isChild: boolean) {
  return `${isChild ? DEFAULT_CHILD_TITLE_PREFIX : DEFAULT_PARENT_TITLE_PREFIX}${new Date().toISOString()}`;
}

function getForkedTitle(title: string) {
  const match = title.match(/^(.+) \(fork #(\d+)\)$/);
  const base = match?.[1];
  const suffix = match?.[2];
  if (base && suffix) {
    const count = Number.parseInt(suffix, 10);
    return `${base} (fork #${count + 1})`;
  }

  return `${title} (fork #1)`;
}

function pageMessages(messages: MessageV2.WithParts[], limit: number, before?: string) {
  const cursor = before ? MessageV2.cursor.decode(before) : undefined;
  const rows = sortMessagesDesc(messages)
    .filter((message) => (cursor ? isOlderMessage(message, cursor) : true))
    .slice(0, limit + 1);

  const more = rows.length > limit;
  const page = more ? rows.slice(0, limit) : rows;
  const tail = page.at(-1);

  return {
    items: [...page].reverse(),
    more,
    cursor:
      more && tail
        ? MessageV2.cursor.encode({
            id: tail.info.id,
            time: tail.info.time.created
          })
        : undefined
  };
}

function isOlderMessage(message: MessageV2.WithParts, cursor: MessageV2.Cursor) {
  return (
    message.info.time.created < cursor.time ||
    (message.info.time.created === cursor.time && message.info.id < cursor.id)
  );
}

function cloneMessagesForFork(messages: MessageV2.WithParts[], sessionID: SessionID, cutoffMessageID?: MessageID) {
  const copied = [] as MessageV2.WithParts[];
  const messageIDs = new Map<string, string>();
  const partIDs = new Map<string, string>();
  const toolCallIDs = new Map<string, string>();

  for (const message of sortMessagesAsc(messages)) {
    if (cutoffMessageID && message.info.id === cutoffMessageID) {
      break;
    }

    const nextMessageID = MessageID.ascending();
    messageIDs.set(message.info.id, nextMessageID);

    const info =
      message.info.role === "assistant"
        ? {
            ...message.info,
            id: nextMessageID,
            sessionID,
            parentID: (messageIDs.get(message.info.parentID) ?? message.info.parentID) as MessageID
          }
        : {
            ...message.info,
            id: nextMessageID,
            sessionID
          };

    const clonedPartIDs = message.parts.map((part) => {
      const nextPartID = PartID.ascending();
      partIDs.set(part.id, nextPartID);
      return [part, nextPartID] as const;
    });

    copied.push({
      info,
      parts: clonedPartIDs.map(([part, nextPartID]) =>
        cloneMessagePartForFork(part, nextPartID, sessionID, nextMessageID, {
          partIDs,
          toolCallIDs
        })
      )
    });
  }

  return copied;
}

function cloneMessagePartForFork(
  part: MessageV2.Part,
  nextPartID: PartID,
  sessionID: SessionID,
  messageID: MessageID,
  maps: {
    partIDs: Map<string, string>;
    toolCallIDs: Map<string, string>;
  }
): MessageV2.Part {
  if (part.type !== "tool") {
    return {
      ...part,
      id: nextPartID,
      sessionID,
      messageID
    };
  }

  const nextCallID = maps.toolCallIDs.get(part.callID) ?? createForkedToolCallID(part.callID);
  maps.toolCallIDs.set(part.callID, nextCallID);
  const nextInput = cloneToolInputForFork(part.tool, part.state.input, maps.partIDs);

  switch (part.state.status) {
    case "pending":
      return {
        ...part,
        id: nextPartID,
        sessionID,
        messageID,
        callID: nextCallID,
        metadata: cloneToolRuntimeMetadataForFork(part.metadata, nextCallID),
        state: {
          ...part.state,
          input: nextInput
        }
      };
    case "running":
      return {
        ...part,
        id: nextPartID,
        sessionID,
        messageID,
        callID: nextCallID,
        metadata: cloneToolRuntimeMetadataForFork(part.metadata, nextCallID),
        state: {
          ...part.state,
          input: nextInput,
          metadata: cloneToolRuntimeMetadataForFork(part.state.metadata, nextCallID)
        }
      };
    case "completed":
      return {
        ...part,
        id: nextPartID,
        sessionID,
        messageID,
        callID: nextCallID,
        metadata: cloneToolRuntimeMetadataForFork(part.metadata, nextCallID),
        state: {
          ...part.state,
          input: nextInput,
          metadata: cloneToolRuntimeMetadataForFork(part.state.metadata, nextCallID) ?? {}
        }
      };
    case "error":
      return {
        ...part,
        id: nextPartID,
        sessionID,
        messageID,
        callID: nextCallID,
        metadata: cloneToolRuntimeMetadataForFork(part.metadata, nextCallID),
        state: {
          ...part.state,
          input: nextInput,
          metadata: cloneToolRuntimeMetadataForFork(part.state.metadata, nextCallID)
        }
      };
    default:
      return assertNever(part.state);
  }
}

function cloneToolInputForFork(
  tool: string,
  input: Record<string, unknown>,
  partIDs: Map<string, string>
) {
  if (tool !== "task") {
    return cloneValue(input);
  }

  const subtaskPartID = input.subtask_part_id;
  if (typeof subtaskPartID !== "string") {
    return cloneValue(input);
  }

  return {
    ...cloneValue(input),
    subtask_part_id: partIDs.get(subtaskPartID) ?? subtaskPartID
  };
}

function cloneToolRuntimeMetadataForFork(metadata: Record<string, unknown> | undefined, nextCallID: string) {
  if (!metadata) {
    return metadata;
  }

  const nextMetadata = cloneValue(metadata);
  rewriteToolRuntimeStateCallID(nextMetadata, PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY, nextCallID);
  rewriteToolRuntimeStateCallID(nextMetadata, PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY, nextCallID);
  return nextMetadata;
}

function rewriteToolRuntimeStateCallID(
  metadata: Record<string, unknown>,
  key: string,
  nextCallID: string
) {
  const candidate = metadata[key];
  if (!candidate || typeof candidate !== "object") {
    return;
  }

  metadata[key] = {
    ...(candidate as Record<string, unknown>),
    callID: nextCallID
  };
}

function createForkedToolCallID(callID: string) {
  return `${callID}_fork_${PartID.ascending()}`;
}

function locateMessageByID(messages: MessageV2.WithParts[], messageID: MessageID) {
  const ordered = sortMessagesAsc(messages);
  const index = ordered.findIndex((message) => message.info.id === messageID);

  if (index < 0) {
    return undefined;
  }

  return {
    ordered,
    index,
    message: ordered[index]!
  };
}

function resolveRevertMessageID(message: MessageV2.WithParts, partID?: PartID) {
  if (partID) {
    return message.info.id;
  }

  if (message.info.role === "assistant") {
    return message.info.parentID;
  }

  return message.info.id;
}

function collectMessagesFromRecord(messages: MessageV2.WithParts[], fromMessageID: MessageID) {
  const ordered = sortMessagesAsc(messages);
  const startIndex = ordered.findIndex((message) => message.info.id === fromMessageID);
  if (startIndex < 0) {
    return [];
  }

  return ordered.slice(startIndex);
}

function collectRemovedToolCallIDs(previousMessages: MessageV2.WithParts[], nextMessages: MessageV2.WithParts[]) {
  const nextCallIDs = collectToolCallIDs(nextMessages);
  const removed: string[] = [];

  for (const callID of collectToolCallIDs(previousMessages)) {
    if (!nextCallIDs.has(callID)) {
      removed.push(callID);
    }
  }

  return removed;
}

function collectRevertCleanupRemovedToolCallIDs(record: StoredSessionRecord) {
  const revert = record.session.revert;
  if (!revert) {
    return [];
  }

  const located = locateMessageByID(record.messages, revert.messageID);
  if (!located) {
    return [];
  }

  const nextMessages = located.ordered.slice(0, located.index);
  const target = cloneValue(located.message);

  if (revert.partID) {
    const partIndex = target.parts.findIndex((part) => part.id === revert.partID);
    if (partIndex >= 0) {
      target.parts = target.parts.slice(0, partIndex);
      nextMessages.push(target);
    } else {
      nextMessages.push(target);
    }
  }

  return collectRemovedToolCallIDs(record.messages, nextMessages);
}

function collectRevertCleanupRuntimeEntries(record: StoredSessionRecord) {
  const revert = record.session.revert;
  if (!revert) {
    return [];
  }

  const located = locateMessageByID(record.messages, revert.messageID);
  if (!located) {
    return [];
  }

  const nextMessages = located.ordered.slice(0, located.index);
  const target = cloneValue(located.message);

  if (revert.partID) {
    const partIndex = target.parts.findIndex((part) => part.id === revert.partID);
    if (partIndex >= 0) {
      target.parts = target.parts.slice(0, partIndex);
      nextMessages.push(target);
    } else {
      nextMessages.push(target);
    }
  }

  const nextCallIDs = collectToolCallIDs(nextMessages);
  return record.messages.flatMap((message) =>
    message.info.role !== "assistant"
      ? []
      : message.parts.flatMap((part) => {
          if (part.type !== "tool" || nextCallIDs.has(part.callID)) {
            return [];
          }
          return collectRuntimeCleanupEntriesFromPart(part, "revert");
        })
  );
}

function collectToolCallIDs(messages: MessageV2.WithParts[]) {
  const callIDs = new Set<string>();

  for (const message of messages) {
    if (message.info.role !== "assistant") {
      continue;
    }

    for (const part of message.parts) {
      if (part.type === "tool") {
        callIDs.add(part.callID);
      }
    }
  }

  return callIDs;
}

function applyRevertCleanup(
  record: StoredSessionRecord,
  store?: SessionLocalPendingToolRuntimeResumeStore,
  shellStore?: SessionLocalPendingShellRuntimeResumeStore,
  cancelPendingRuntimeProducer?: (callID: string) => void
) {
  const revert = record.session.revert;
  if (!revert) {
    return;
  }

  const previousMessages = record.messages;
  const located = locateMessageByID(record.messages, revert.messageID);
  if (!located) {
    const next = cloneValue(record.session);
    delete next.revert;
    next.time.updated = Date.now();
    record.session = next;
    return;
  }

  const nextMessages = located.ordered.slice(0, located.index);
  const target = cloneValue(located.message);

  if (revert.partID) {
    const partIndex = target.parts.findIndex((part) => part.id === revert.partID);
    if (partIndex >= 0) {
      target.parts = target.parts.slice(0, partIndex);
      nextMessages.push(target);
    } else {
      nextMessages.push(target);
    }
  }

  record.messages = nextMessages;
  for (const callID of collectRemovedToolCallIDs(previousMessages, nextMessages)) {
    cancelPendingRuntimeProducer?.(callID);
  }
  reconcilePendingToolRuntimeResumeStoreWithMessages(store, previousMessages, nextMessages);
  reconcilePendingShellRuntimeResumeStoreWithMessages(shellStore, previousMessages, nextMessages);

  const nextSession = cloneValue(record.session);
  delete nextSession.revert;
  nextSession.summary = buildSummary(collectSummaryDiffs(nextMessages));
  nextSession.time.updated = Date.now();
  record.session = nextSession;
}

function collectSummaryDiffs(messages: MessageV2.WithParts[]) {
  const diffs: Snapshot.FileDiff[] = [];

  for (const message of messages) {
    if (message.info.role === "user" && message.info.summary?.diffs) {
      diffs.push(...message.info.summary.diffs.map(cloneValue));
    }

    for (const part of message.parts) {
      if (part.type !== "patch") {
        continue;
      }

      diffs.push(
        ...part.files.map((file) => ({
          file,
          before: "",
          after: "",
          additions: 0,
          deletions: 0,
          status: "modified" as const
        }))
      );
    }
  }

  return diffs;
}

function buildSummary(diffs: Snapshot.FileDiff[]): NonNullable<Session.Info["summary"]> {
  return {
    additions: diffs.reduce((sum, diff) => sum + diff.additions, 0),
    deletions: diffs.reduce((sum, diff) => sum + diff.deletions, 0),
    files: diffs.length,
    diffs
  };
}

function applyExecutionArtifacts(
  session: Session.Info,
  messages: MessageV2.WithParts[],
  updatedAt: number,
  execution: SessionExecutionResult
) {
  const next: Session.Info = {
    ...session,
    time: {
      ...session.time,
      updated: updatedAt
    }
  };

  if (execution.diff && execution.diff.length > 0) {
    next.summary = buildSummary(mergeDiffs(session.summary?.diffs ?? collectSummaryDiffs(messages), execution.diff));
  }

  return next;
}

function mergeDiffs(existing: Snapshot.FileDiff[], incoming: Snapshot.FileDiff[]) {
  const merged = new Map<string, Snapshot.FileDiff>();

  for (const diff of existing) {
    merged.set(diff.file, cloneValue(diff));
  }

  for (const diff of incoming) {
    merged.set(diff.file, cloneValue(diff));
  }

  return Array.from(merged.values()).sort((left, right) => compareIdsAsc(left.file, right.file));
}

function scanSessionHistory(messages: MessageV2.WithParts[]): SessionHistoryScan {
  const ordered = sortMessagesAsc(messages);
  let lastUser: SessionHistoryScan["lastUser"];
  let lastAssistant: SessionHistoryScan["lastAssistant"];
  let lastFinishedAssistant: SessionHistoryScan["lastFinishedAssistant"];

  for (let index = ordered.length - 1; index >= 0; index--) {
    const message = ordered[index];
    if (!message) {
      continue;
    }

    if (!lastAssistant && message.info.role === "assistant") {
      lastAssistant = message as MessageV2.AssistantWithParts;
    }

    if (!lastFinishedAssistant && message.info.role === "assistant" && message.info.finish) {
      lastFinishedAssistant = message as MessageV2.AssistantWithParts;
    }

    if (!lastUser && message.info.role === "user") {
      lastUser = message as MessageV2.WithParts & { info: MessageV2.User };
    }

    if (lastUser && lastAssistant && lastFinishedAssistant) {
      break;
    }
  }

  const pendingAssistant =
    lastAssistant && isAssistantAwaitingContinuation(lastAssistant) ? lastAssistant : undefined;
  const linkedUser =
    pendingAssistant && pendingAssistant.info.parentID
      ? ordered.find(
          (message): message is MessageV2.WithParts & { info: MessageV2.User } =>
            message.info.role === "user" && message.info.id === pendingAssistant.info.parentID
        )
      : undefined;
  const effectiveUser = linkedUser ?? lastUser;
  const pending = effectiveUser && pendingAssistant ? resolvePendingContinuationItems(effectiveUser, pendingAssistant) : [];

  return {
    lastUser: effectiveUser,
    lastAssistant,
    lastFinishedAssistant,
    pendingAssistant,
    pending,
    source: isCommandUserMessage(effectiveUser) ? "command" : "prompt"
  };
}

function resolvePendingContinuationItems(
  message: MessageV2.WithParts & { info: MessageV2.User },
  assistant: MessageV2.AssistantWithParts
) {
  const subtasks = message.parts.filter((part): part is MessageV2.SubtaskPart => part.type === "subtask");
  const taskTools = assistant.parts.filter((part): part is MessageV2.ToolPart => part.type === "tool" && part.tool === "task");
  const terminalTaskTools = taskTools.filter((part) => part.state.status === "completed" || part.state.status === "error");
  const completedSubtaskPartIDs = new Set(
    terminalTaskTools
      .map(getToolSubtaskPartID)
      .filter((partID): partID is PartID => Boolean(partID))
  );
  const fallbackCompletedCount = terminalTaskTools.filter((part) => !getToolSubtaskPartID(part)).length;
  const pendingTaskTools = taskTools.filter((part) => isPendingTool(part));
  const pendingToolsBySubtaskPartID = new Map<PartID, MessageV2.ToolPart>();
  const fallbackPendingTaskTools: MessageV2.ToolPart[] = [];

  for (const tool of pendingTaskTools) {
    const subtaskPartID = getToolSubtaskPartID(tool);
    if (subtaskPartID && !pendingToolsBySubtaskPartID.has(subtaskPartID)) {
      pendingToolsBySubtaskPartID.set(subtaskPartID, tool);
      continue;
    }

    fallbackPendingTaskTools.push(tool);
  }

  let remainingSubtasks = subtasks.filter((subtask) => !subtask.id || !completedSubtaskPartIDs.has(PartID.make(subtask.id)));
  if (fallbackCompletedCount > 0) {
    remainingSubtasks = remainingSubtasks.slice(fallbackCompletedCount);
  }

  const consumedToolIDs = new Set<string>();
  const subtaskItems = remainingSubtasks.map((subtask) => {
    const matchedByID = subtask.id ? pendingToolsBySubtaskPartID.get(PartID.make(subtask.id)) : undefined;
    const tool = matchedByID ?? fallbackPendingTaskTools.shift();
    if (tool) {
      consumedToolIDs.add(tool.callID);
      return {
        kind: "subtask",
        subtask,
        tool
      } satisfies SessionContinuationItem;
    }

    return {
      kind: "subtask",
      subtask
    } satisfies SessionContinuationItem;
  });
  const otherPendingTools = assistant.parts
    .filter((part): part is MessageV2.ToolPart => part.type === "tool" && isPendingTool(part))
    .filter((part) => !consumedToolIDs.has(part.callID))
    .map(
      (tool) =>
        createPendingToolContinuationItem(tool)
    );

  return [...subtaskItems, ...otherPendingTools];
}

function createPendingToolContinuationItem(tool: MessageV2.ToolPart): SessionContinuationItem {
  const strategy = resolvePendingToolContinuationStrategy(tool);
  if (isPendingShellContinuationTool(tool, strategy)) {
    const resumeState = buildPendingShellRuntimeResumeState(tool);
    if (resumeState) {
      return {
        kind: "shell",
        tool,
        strategy,
        resumeState,
        command: resumeState.command
      } satisfies SessionContinuationItem;
    }
  }

  return {
    kind: "tool",
    tool,
    strategy
  } satisfies SessionContinuationItem;
}

function hydratePendingToolRuntimeResumeStoreFromContinuationItems(
  store: SessionLocalPendingToolRuntimeResumeStore,
  items: SessionContinuationItem[]
) {
  for (const item of items) {
    if (item.kind !== "tool" || item.strategy !== "runtime_resume") {
      continue;
    }

    if (store.get(item.tool.callID)) {
      continue;
    }

    syncPendingToolRuntimeResumeStoreWithToolPart(store, item.tool);
  }
}

function hydratePendingShellRuntimeResumeStoreFromContinuationItems(
  store: SessionLocalPendingShellRuntimeResumeStore | undefined,
  items: SessionContinuationItem[]
) {
  if (!store) {
    return;
  }

  for (const item of items) {
    if (item.kind !== "shell" || item.strategy !== "runtime_resume") {
      continue;
    }

    if (store.get(item.tool.callID)) {
      continue;
    }

    syncPendingShellRuntimeResumeStoreWithToolPart(store, item.tool);
  }
}

function hydratePendingToolRuntimeResumeStoreFromMessages(
  store: SessionLocalPendingToolRuntimeResumeStore,
  messages: MessageV2.WithParts[]
) {
  for (const message of messages) {
    if (message.info.role !== "assistant") {
      continue;
    }

    for (const part of message.parts) {
      if (part.type !== "tool") {
        continue;
      }

      syncPendingToolRuntimeResumeStoreWithToolPart(store, part);
    }
  }
}

function hydratePendingShellRuntimeResumeStoreFromMessages(
  store: SessionLocalPendingShellRuntimeResumeStore | undefined,
  messages: MessageV2.WithParts[]
) {
  if (!store) {
    return;
  }

  for (const message of messages) {
    if (message.info.role !== "assistant") {
      continue;
    }

    for (const part of message.parts) {
      if (part.type !== "tool") {
        continue;
      }

      syncPendingShellRuntimeResumeStoreWithToolPart(store, part);
    }
  }
}

function reconcilePendingToolRuntimeResumeStoreWithMessages(
  store: SessionLocalPendingToolRuntimeResumeStore | undefined,
  previousMessages: MessageV2.WithParts[],
  nextMessages: MessageV2.WithParts[]
) {
  if (!store) {
    return;
  }

  cleanupPendingToolRuntimeResumeStoreFromMessages(store, previousMessages);
  hydratePendingToolRuntimeResumeStoreFromMessages(store, nextMessages);
}

function reconcilePendingShellRuntimeResumeStoreWithMessages(
  store: SessionLocalPendingShellRuntimeResumeStore | undefined,
  previousMessages: MessageV2.WithParts[],
  nextMessages: MessageV2.WithParts[]
) {
  if (!store) {
    return;
  }

  cleanupPendingShellRuntimeResumeStoreFromMessages(store, previousMessages);
  hydratePendingShellRuntimeResumeStoreFromMessages(store, nextMessages);
}

function cleanupPendingToolRuntimeResumeStoreFromMessages(
  store: SessionLocalPendingToolRuntimeResumeStore,
  messages: MessageV2.WithParts[]
) {
  for (const message of messages) {
    cleanupPendingToolRuntimeResumeStoreFromMessage(store, message);
  }
}

function cleanupPendingShellRuntimeResumeStoreFromMessages(
  store: SessionLocalPendingShellRuntimeResumeStore | undefined,
  messages: MessageV2.WithParts[]
) {
  if (!store) {
    return;
  }

  for (const message of messages) {
    cleanupPendingShellRuntimeResumeStoreFromMessage(store, message);
  }
}

function cleanupPendingToolRuntimeResumeStoreFromMessage(
  store: SessionLocalPendingToolRuntimeResumeStore,
  message: MessageV2.WithParts | undefined
) {
  if (!message || message.info.role !== "assistant") {
    return;
  }

  for (const part of message.parts) {
    cleanupPendingToolRuntimeResumeStoreFromPart(store, part);
  }
}

function cleanupPendingShellRuntimeResumeStoreFromMessage(
  store: SessionLocalPendingShellRuntimeResumeStore | undefined,
  message: MessageV2.WithParts | undefined
) {
  if (!store || !message || message.info.role !== "assistant") {
    return;
  }

  for (const part of message.parts) {
    cleanupPendingShellRuntimeResumeStoreFromPart(store, part);
  }
}

function cleanupPendingToolRuntimeResumeStoreFromPart(
  store: SessionLocalPendingToolRuntimeResumeStore,
  part: MessageV2.Part | undefined
) {
  if (!part || part.type !== "tool") {
    return;
  }

  store.delete(part.callID);
}

function cleanupPendingShellRuntimeResumeStoreFromPart(
  store: SessionLocalPendingShellRuntimeResumeStore | undefined,
  part: MessageV2.Part | undefined
) {
  if (!store || !part || part.type !== "tool") {
    return;
  }

  store.delete(part.callID);
  store.deleteActive(part.callID);
}

function reconcilePendingToolRuntimeResumeStoreWithPartChange(
  store: SessionLocalPendingToolRuntimeResumeStore,
  previous: MessageV2.Part | undefined,
  next: MessageV2.Part | undefined
) {
  if (previous?.type === "tool") {
    if (next?.type !== "tool" || next.callID !== previous.callID) {
      store.delete(previous.callID);
    }
  }

  if (next?.type === "tool") {
    syncPendingToolRuntimeResumeStoreWithToolPart(store, next);
  }
}

function reconcilePendingShellRuntimeResumeStoreWithPartChange(
  store: SessionLocalPendingShellRuntimeResumeStore | undefined,
  previous: MessageV2.Part | undefined,
  next: MessageV2.Part | undefined
) {
  if (!store) {
    return;
  }

  if (previous?.type === "tool") {
    if (next?.type !== "tool" || next.callID !== previous.callID) {
      store.delete(previous.callID);
      store.deleteActive(previous.callID);
    }
  }

  if (next?.type === "tool") {
    syncPendingShellRuntimeResumeStoreWithToolPart(store, next);
  }
}

function syncPendingToolRuntimeResumeStoreWithToolPart(
  store: SessionLocalPendingToolRuntimeResumeStore | undefined,
  tool: MessageV2.ToolPart,
  mode: "set" | "write" = "set",
  session?: Pick<Session.Info, "id" | "directory">
) {
  if (!store) {
    return;
  }

  const record = createSessionLocalPendingToolRuntimeResumeRecordFromToolPart(tool);
  if (!record) {
    store.delete(tool.callID);
    return;
  }

  const existing = store.get(tool.callID);
  if (existing && isTerminalPendingRuntimeRecord(existing) && !isTerminalPendingRuntimeRecord(record)) {
    return;
  }

  // Hydration paths use `set()` so fork/seed/update can intentionally recreate state.
  // Live runtime writeback paths use `write()` so cleanup tombstones block late resurrection.
  if (mode === "write") {
    if (!store.write(record) && session) {
      publishRuntimeWriteBlockedEvent({
        sessionID: session.id,
        callID: tool.callID,
        runtime: "tool",
        source: "tool_record",
        directory: session.directory
      });
    }
    return;
  }

  store.set(record);
}

function syncPendingShellRuntimeResumeStoreWithToolPart(
  store: SessionLocalPendingShellRuntimeResumeStore | undefined,
  tool: MessageV2.ToolPart
) {
  if (!store) {
    return;
  }

  const record = createSessionLocalPendingShellRuntimeResumeRecordFromToolPart(tool);
  if (!record) {
    store.delete(tool.callID);
    return;
  }

  // Shell hydration/seed/explicit replacement paths use `set()`.
  // Live shell writeback only goes through `writePendingShellRuntimeResumeRecord()`, so cleanup tombstones still block resurrection.
  store.set(record);
}

function isTerminalPendingRuntimeRecord(record: SessionLocalPendingToolRuntimeResumeRecord) {
  return record.status === "completed" || record.status === "error" || record.status === "aborted";
}

function buildPendingRuntimeToolStateViewFromActiveSnapshot(
  snapshot: {
    scope: "session_local";
    kind: "tool";
    sessionID: SessionID;
    callID: string;
    tool: string;
    startedAt: number;
    output: string;
    stage: "starting" | "running";
    updates: Array<{
      type: "status" | "log";
      text: string;
      createdAt: number;
      stage?: "starting" | "running";
    }>;
  }
): SessionPendingRuntimeToolStateView {
  const events = buildPendingRuntimeToolEventsFromActiveSnapshot(snapshot);
  const progress = buildPendingRuntimeToolProgressView(events, snapshot.stage);

  return {
    scope: snapshot.scope,
    kind: snapshot.kind,
    sessionID: snapshot.sessionID,
    callID: snapshot.callID,
    tool: snapshot.tool,
    stateKind: "active_execution",
    backing: "active_execution",
    resolution: "active_execution",
    status: "running",
    terminal: false,
    ...(snapshot.output ? { output: snapshot.output } : {}),
    events,
    ...(progress ? { progress } : {})
  };
}

function buildPendingRuntimeToolStateViewFromRecord(
  record: SessionLocalPendingToolRuntimeResumeRecord
): SessionPendingRuntimeToolStateView {
  const terminal = isTerminalPendingRuntimeRecord(record);
  const events = buildPendingRuntimeToolEventsFromRecord(record, terminal);
  const progress = buildPendingRuntimeToolProgressView(events);

  return {
    scope: record.scope,
    kind: record.kind,
    sessionID: record.sessionID,
    callID: record.callID,
    tool: record.tool,
    stateKind: "runtime_record",
    backing: terminal ? "terminal_record" : "runtime_record",
    resolution: terminal ? "terminal_record" : record.status === "pending" ? "pending_record" : "running_record",
    status: record.status,
    terminal,
    ...(record.output ? { output: record.output } : {}),
    ...(record.error ? { error: record.error } : {}),
    events,
    ...(progress ? { progress } : {})
  };
}

function isTerminalPendingShellRuntimeRecord(record: SessionLocalPendingShellRuntimeResumeRecord) {
  return record.status === "completed" || record.status === "error" || record.status === "aborted";
}

function buildPendingRuntimeToolStateViewFromShellActiveSnapshot(
  snapshot: SessionLocalPendingShellRuntimeActiveExecutionSnapshot
): SessionPendingRuntimeToolStateView {
  const events = buildPendingRuntimeToolEventsFromShellActiveSnapshot(snapshot);
  const progress = buildPendingRuntimeToolProgressView(events);

  return {
    scope: snapshot.scope,
    kind: snapshot.kind,
    sessionID: snapshot.sessionID,
    callID: snapshot.callID,
    tool: snapshot.tool,
    command: snapshot.command,
    ...(snapshot.cwd ? { cwd: snapshot.cwd } : {}),
    ...(snapshot.shell ? { shell: snapshot.shell } : {}),
    stateKind: "active_execution",
    backing: "active_execution",
    resolution: "active_execution",
    status: "running",
    terminal: false,
    ...(snapshot.output ? { output: snapshot.output } : {}),
    events,
    ...(progress ? { progress } : {})
  };
}

function buildPendingRuntimeToolStateViewFromShellRecord(
  record: SessionLocalPendingShellRuntimeResumeRecord
): SessionPendingRuntimeToolStateView {
  const terminal = isTerminalPendingShellRuntimeRecord(record);
  const events = buildPendingRuntimeToolEventsFromShellRecord(record, terminal);
  const progress = buildPendingRuntimeToolProgressView(events);

  return {
    scope: record.scope,
    kind: record.kind,
    sessionID: record.sessionID,
    callID: record.callID,
    tool: record.tool,
    command: record.command,
    ...(record.cwd ? { cwd: record.cwd } : {}),
    ...(record.shell ? { shell: record.shell } : {}),
    stateKind: "runtime_record",
    backing: terminal ? "terminal_record" : "runtime_record",
    resolution: terminal ? "terminal_record" : record.status === "pending" ? "pending_record" : "running_record",
    status: record.status,
    terminal,
    ...(record.output ? { output: record.output } : {}),
    ...(record.error ? { error: record.error } : {}),
    events,
    ...(progress ? { progress } : {})
  };
}

function buildPendingRuntimeToolEventsFromActiveSnapshot(
  snapshot: {
    callID: string;
    stage: "starting" | "running";
    startedAt: number;
    updates: Array<{
      type: "status" | "log";
      text: string;
      createdAt: number;
      stage?: "starting" | "running";
    }>;
  }
): SessionPendingRuntimeToolEventView[] {
  if (snapshot.updates.length === 0) {
    return [
      createPendingRuntimeToolEventView({
        callID: snapshot.callID,
        sequence: 0,
        origin: "active_execution",
        category: "status",
        status: "running",
        terminal: false,
        text: `Runtime tool call "${snapshot.callID}" is ${snapshot.stage}.`,
        createdAt: snapshot.startedAt,
        stage: snapshot.stage
      })
    ];
  }

  return snapshot.updates.map((event, index) =>
    createPendingRuntimeToolEventView({
      callID: snapshot.callID,
      sequence: getSessionLocalPendingToolRuntimeProgressEventSequence(event) ?? index + 1,
      origin: "active_execution",
      category: event.type,
      status: "running",
      terminal: false,
      text: event.text,
      createdAt: event.createdAt,
      stage: event.stage ?? snapshot.stage
    })
  );
}

function buildPendingRuntimeToolEventsFromRecord(
  record: SessionLocalPendingToolRuntimeResumeRecord,
  terminal: boolean
): SessionPendingRuntimeToolEventView[] {
  const events: SessionPendingRuntimeToolEventView[] = [
    createPendingRuntimeToolEventView({
      callID: record.callID,
      sequence: 0,
      origin: "runtime_record",
      category: "status",
      status: record.status,
      terminal,
      text: buildPendingRuntimeToolRecordStatusText(record),
      createdAt: resolvePendingRuntimeToolRecordEventTime(record, "status")
    })
  ];

  if (record.output) {
    events.push(
      createPendingRuntimeToolEventView({
        callID: record.callID,
        sequence: events.length,
        origin: "runtime_record",
        category: "log",
        status: record.status,
        terminal,
        text: record.output,
        createdAt: resolvePendingRuntimeToolRecordEventTime(record, "detail")
      })
    );
  }

  if (record.error) {
    events.push(
      createPendingRuntimeToolEventView({
        callID: record.callID,
        sequence: events.length,
        origin: "runtime_record",
        category: "error",
        status: record.status,
        terminal,
        text: record.error,
        createdAt: resolvePendingRuntimeToolRecordEventTime(record, "detail")
      })
    );
  }

  return events;
}

function buildPendingRuntimeToolEventsFromShellActiveSnapshot(
  snapshot: SessionLocalPendingShellRuntimeActiveExecutionSnapshot
): SessionPendingRuntimeToolEventView[] {
  const events: SessionPendingRuntimeToolEventView[] = [
    createPendingRuntimeToolEventView({
      callID: snapshot.callID,
      sequence: 0,
      origin: "active_execution",
      category: "status",
      status: "running",
      terminal: false,
      text: buildPendingShellActiveStatusText(snapshot),
      createdAt: snapshot.startedAt
    })
  ];

  for (const event of getSessionLocalPendingShellRuntimeProgressEvents(snapshot)) {
    events.push(
      createPendingRuntimeToolEventView({
        callID: snapshot.callID,
        sequence: event.sequence,
        origin: "active_execution",
        category: event.category,
        status: "running",
        terminal: false,
        text: event.text,
        createdAt: event.createdAt
      })
    );
  }

  return events;
}

function buildPendingRuntimeToolEventsFromShellRecord(
  record: SessionLocalPendingShellRuntimeResumeRecord,
  terminal: boolean
): SessionPendingRuntimeToolEventView[] {
  const events: SessionPendingRuntimeToolEventView[] = [
    createPendingRuntimeToolEventView({
      callID: record.callID,
      sequence: 0,
      origin: "runtime_record",
      category: "status",
      status: record.status,
      terminal,
      text: buildPendingShellRecordStatusText(record),
      createdAt: resolvePendingShellRecordEventTime(record, "status")
    })
  ];

  if (record.output) {
    events.push(
      createPendingRuntimeToolEventView({
        callID: record.callID,
        sequence: events.length,
        origin: "runtime_record",
        category: "log",
        status: record.status,
        terminal,
        text: record.output,
        createdAt: resolvePendingShellRecordEventTime(record, "detail")
      })
    );
  }

  if (record.error) {
    events.push(
      createPendingRuntimeToolEventView({
        callID: record.callID,
        sequence: events.length,
        origin: "runtime_record",
        category: "error",
        status: record.status,
        terminal,
        text: record.error,
        createdAt: resolvePendingShellRecordEventTime(record, "detail")
      })
    );
  }

  return events;
}

function createPendingRuntimeToolEventView(input: {
  callID: string;
  sequence: number;
  origin: "active_execution" | "runtime_record";
  category: "status" | "log" | "error";
  status: "pending" | "running" | "completed" | "error" | "aborted";
  terminal: boolean;
  text: string;
  createdAt?: number;
  stage?: "starting" | "running";
}): SessionPendingRuntimeToolEventView {
  return {
    kind: "runtime_event",
    id: `${input.origin}:${input.callID}:${input.sequence}`,
    sequence: input.sequence,
    origin: input.origin,
    category: input.category,
    status: input.status,
    terminal: input.terminal,
    text: input.text,
    ...(input.createdAt !== undefined ? { createdAt: input.createdAt } : {}),
    ...(input.stage ? { stage: input.stage } : {})
  };
}

function buildPendingRuntimeToolProgressView(
  events: SessionPendingRuntimeToolEventView[],
  stage?: "starting" | "running"
) {
  if (!stage && events.length === 0) {
    return undefined;
  }

  const latestEvent = events.at(-1);
  return {
    ...(stage ? { stage } : {}),
    ...(latestEvent ? { latestEvent } : {}),
    eventCount: events.length
  };
}

function buildPendingRuntimeToolRecordStatusText(record: SessionLocalPendingToolRuntimeResumeRecord) {
  switch (record.status) {
    case "pending":
      return `Runtime tool "${record.tool}" is queued for resume.`;
    case "running":
      return `Runtime tool "${record.tool}" is still running.`;
    case "completed":
      return `Runtime tool "${record.tool}" completed.`;
    case "error":
      return `Runtime tool "${record.tool}" failed.`;
    case "aborted":
      return `Runtime tool "${record.tool}" was aborted.`;
  }
}

function buildPendingShellActiveStatusText(snapshot: SessionLocalPendingShellRuntimeActiveExecutionSnapshot) {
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

function buildPendingShellRecordStatusText(record: SessionLocalPendingShellRuntimeResumeRecord) {
  switch (record.status) {
    case "pending":
      return `Shell command "${record.command}" is queued for resume.`;
    case "running":
      return `Shell command "${record.command}" is still running.`;
    case "completed":
      return `Shell command "${record.command}" completed.`;
    case "error":
      return `Shell command "${record.command}" failed.`;
    case "aborted":
      return `Shell command "${record.command}" was aborted.`;
  }
}

function resolvePendingRuntimeToolRecordEventTime(
  record: SessionLocalPendingToolRuntimeResumeRecord,
  phase: "status" | "detail"
) {
  if (phase === "status") {
    return isTerminalPendingRuntimeRecord(record)
      ? record.completedAt ?? record.startedAt
      : record.startedAt ?? record.completedAt;
  }

  return record.completedAt ?? record.startedAt;
}

function resolvePendingShellRecordEventTime(
  record: SessionLocalPendingShellRuntimeResumeRecord,
  phase: "status" | "detail"
) {
  if (phase === "status") {
    return isTerminalPendingShellRuntimeRecord(record)
      ? record.completedAt ?? record.startedAt
      : record.startedAt ?? record.completedAt;
  }

  return record.completedAt ?? record.startedAt;
}

function isPendingTool(part: MessageV2.ToolPart) {
  return part.state.status === "pending" || part.state.status === "running";
}

function isPendingShellContinuationTool(
  tool: MessageV2.ToolPart,
  strategy: ReturnType<typeof resolvePendingToolContinuationStrategy>
) {
  if (tool.tool !== "bash" || strategy !== "runtime_resume") {
    return false;
  }

  const state = resolvePendingToolRuntimeResumeState(tool);
  if (state?.scope === "session_local" && state.tool === "bash") {
    return true;
  }

  const shellState = resolvePendingShellRuntimeResumeState(tool);
  if (shellState?.scope === "session_local" && shellState.tool === "bash") {
    return true;
  }

  return resolvePendingToolRuntimeResumeHandlerName(tool) === SessionLocalPendingToolRuntimeResumeHandlerName.Bash;
}

function getToolSubtaskPartID(part: MessageV2.ToolPart) {
  const value = part.state.input.subtask_part_id;
  return typeof value === "string" && value.length > 0 ? PartID.make(value) : undefined;
}

function locateAssistantToolPartByCallID(messages: MessageV2.WithParts[], callID: string) {
  for (const message of sortMessagesDesc(messages)) {
    if (message.info.role !== "assistant") {
      continue;
    }

    const partIndex = message.parts.findIndex((part) => part.type === "tool" && part.callID === callID);
    if (partIndex >= 0) {
      return {
        message: message as MessageV2.AssistantWithParts,
        partIndex,
        tool: message.parts[partIndex] as MessageV2.ToolPart
      };
    }
  }

  return undefined;
}

function getToolParts(message: MessageV2.AssistantWithParts) {
  return message.parts.filter((part): part is MessageV2.ToolPart => part.type === "tool");
}

function isCommandUserMessage(message?: MessageV2.WithParts & { info: MessageV2.User }) {
  if (!message) {
    return false;
  }

  return message.parts.some(
    (part) => part.type === "text" && part.metadata?.source === "command"
  );
}

function resolvePendingRuntimeToolProducer(tool: MessageV2.ToolPart) {
  const candidate =
    tool.metadata?.[SESSION_LOCAL_RUNTIME_PRODUCER_METADATA_KEY] ??
    ("metadata" in tool.state ? tool.state.metadata?.[SESSION_LOCAL_RUNTIME_PRODUCER_METADATA_KEY] : undefined);

  return candidate === "session_local_mcp" ? candidate : undefined;
}

function isContinuationPromptInput(input: SessionRouteContract.PromptBody) {
  return (
    input.parts.length === 0 &&
    input.messageID === undefined &&
    input.noReply !== true &&
    input.agent === undefined &&
    input.model === undefined &&
    input.system === undefined &&
    input.tools === undefined &&
    input.format === undefined &&
    input.variant === undefined
  );
}

function shouldReturnLastAssistantWithoutNewUser(scan: SessionHistoryScan) {
  if (!scan.lastUser || !scan.lastAssistant || scan.pendingAssistant) {
    return false;
  }

  if (!isAssistantTerminal(scan.lastAssistant)) {
    return false;
  }

  return compareIdsAsc(scan.lastUser.info.id, scan.lastAssistant.info.id) < 0;
}

function isAssistantAwaitingContinuation(message: MessageV2.AssistantWithParts) {
  return !isAssistantTerminal(message);
}

function isAssistantTerminal(message: Pick<MessageV2.Assistant, "finish"> | MessageV2.AssistantWithParts) {
  const finish = "info" in message ? message.info.finish : message.finish;
  return Boolean(finish && !["tool-calls", "unknown"].includes(finish));
}

function normalizePromptBodyParts(input: SessionRouteContract.PromptBody): SessionRouteContract.PromptBody {
  if (input.parts.length === 0) {
    return input;
  }

  return {
    ...input,
    parts: ensurePromptPartIDs(input.parts)
  };
}

function normalizePreparedCommandExecution(
  prepared: Awaited<ReturnType<typeof prepareSessionCommandExecution>>
): Awaited<ReturnType<typeof prepareSessionCommandExecution>> {
  if (prepared.prompt.parts.length === 0) {
    return prepared;
  }

  return {
    ...prepared,
    prompt: {
      ...prepared.prompt,
      parts: ensurePromptPartIDs(prepared.prompt.parts)
    }
  };
}

function ensurePromptPartIDs(parts: SessionPrompt.PartInput[]) {
  return parts.map((part) => (part.id ? part : { ...part, id: PartID.ascending() }));
}

function createPromptUserMessage(
  record: StoredSessionRecord,
  sessionID: SessionID,
  input: SessionRouteContract.PromptBody,
  agent: string,
  model: SessionResolvedModel
): MessageV2.WithParts {
  const messageID = ensureAvailableMessageID(record.messages, input.messageID);
  const created = Date.now();

  return {
    info: {
      id: messageID,
      sessionID,
      role: "user",
      time: {
        created
      },
      agent,
      model,
      ...(input.tools ? { tools: input.tools } : {}),
      ...(input.system ? { system: input.system } : {}),
      ...(input.format ? { format: input.format } : {}),
      ...(input.variant ? { variant: input.variant } : {})
    },
    parts: createPromptParts(sessionID, messageID, input.parts)
  };
}

function createCommandUserMessage(
  record: StoredSessionRecord,
  sessionID: SessionID,
  input: SessionRouteContract.CommandBody,
  agent: string,
  model: SessionResolvedModel,
  resolvedParts?: SessionPrompt.PartInput[]
): MessageV2.WithParts {
  const messageID = ensureAvailableMessageID(record.messages, input.messageID);
  const created = Date.now();
  const parts: MessageV2.Part[] = resolvedParts
    ? createPromptParts(sessionID, messageID, tagCommandPromptParts(resolvedParts, input.command, input.arguments))
    : [
        createTextPart(
          sessionID,
          messageID,
          formatCommandInvocation(input.command, input.arguments),
          created,
          created,
          {
            source: "command",
            command: input.command,
            arguments: input.arguments
          }
        ),
        ...createStoredFileParts(sessionID, messageID, input.parts)
      ];

  return {
    info: {
      id: messageID,
      sessionID,
      role: "user",
      time: {
        created
      },
      agent,
      model,
      variant: input.variant
    },
    parts
  };
}

function createShellUserMessage(
  record: StoredSessionRecord,
  sessionID: SessionID,
  input: SessionRouteContract.ShellBody,
  agent: string,
  model: SessionResolvedModel
): MessageV2.WithParts {
  const messageID = ensureAvailableMessageID(record.messages, MessageID.ascending());
  const created = Date.now();

  return {
    info: {
      id: messageID,
      sessionID,
      role: "user",
      time: {
        created
      },
      agent,
      model
    },
    parts: [
      createTextPart(
        sessionID,
        messageID,
        `Run shell command:\n${input.command}`,
        created,
        created
      )
    ]
  };
}

function createAssistantMessage(input: {
  session: Session.Info;
  parentID: MessageID;
  agent: string;
  model: SessionResolvedModel;
  text: string;
  mode?: string;
  finish?: string;
  variant?: string;
  executionParts?: SessionExecutionPartSeed[];
}): MessageV2.AssistantWithParts {
  const messageID = MessageID.ascending();
  const created = Date.now();
  const completed = created;
  const parts = materializeExecutionParts(
    input.session.id,
    messageID,
    input.text,
    created,
    completed,
    input.executionParts
  );

  return {
    info: {
      id: messageID,
      sessionID: input.session.id,
      role: "assistant",
      time: {
        created,
        completed
      },
      parentID: input.parentID,
      modelID: input.model.modelID,
      providerID: input.model.providerID,
      mode: input.mode ?? "inline",
      agent: input.agent,
      path: {
        cwd: input.session.directory,
        root: input.session.directory
      },
      cost: 0,
      tokens: {
        input: 0,
        output: 0,
        reasoning: 0,
        cache: {
          read: 0,
          write: 0
        }
      },
      finish: input.finish,
      variant: input.variant
    },
    parts
  };
}

function createAssistantPlaceholderMessage(input: {
  session: Session.Info;
  parentID: MessageID;
  agent: string;
  model: SessionResolvedModel;
  mode?: string;
  variant?: string;
}): MessageV2.AssistantWithParts {
  const messageID = MessageID.ascending();
  const created = Date.now();

  return {
    info: {
      id: messageID,
      sessionID: input.session.id,
      role: "assistant",
      time: {
        created
      },
      parentID: input.parentID,
      modelID: input.model.modelID,
      providerID: input.model.providerID,
      mode: input.mode ?? "inline",
      agent: input.agent,
      path: {
        cwd: input.session.directory,
        root: input.session.directory
      },
      cost: 0,
      tokens: {
        input: 0,
        output: 0,
        reasoning: 0,
        cache: {
          read: 0,
          write: 0
        }
      },
      variant: input.variant
    },
    parts: []
  };
}

function finalizeAssistantMessage(
  message: MessageV2.AssistantWithParts,
  input: {
    session: Session.Info;
    agent: string;
    model: SessionResolvedModel;
    text: string;
    mode?: string;
    finish?: string;
    variant?: string;
    executionParts?: SessionExecutionPartSeed[];
  }
) {
  message.info.agent = input.agent;
  message.info.modelID = input.model.modelID;
  message.info.providerID = input.model.providerID;
  message.info.mode = input.mode ?? message.info.mode ?? "inline";
  message.info.variant = input.variant;
  message.info.finish = input.finish;
  message.info.time.completed = Date.now();
  message.info.path = {
    cwd: input.session.directory,
    root: input.session.directory
  };

  if (message.parts.length === 0) {
    message.parts = materializeExecutionParts(
      input.session.id,
      message.info.id,
      input.text,
      message.info.time.created,
      message.info.time.completed,
      input.executionParts
    );
    return;
  }

  const hasTextPart = message.parts.some((part) => part.type === "text");
  if (!hasTextPart && input.text.trim().length > 0) {
    message.parts.push(
      createTextPart(
        input.session.id,
        message.info.id,
        input.text,
        message.info.time.created,
        message.info.time.completed
      )
    );
  }
}

async function publishStoredMessage(record: StoredSessionRecord, message: MessageV2.WithParts) {
  record.messages.push(message);
  await publishMessageUpdated(record.session, message);
  await publishMessageParts(record.session, message.parts);
}

async function appendAssistantPlaceholder(
  record: StoredSessionRecord,
  input: {
    parentID: MessageID;
    agent: string;
    model: SessionResolvedModel;
    mode?: string;
    variant?: string;
  }
) {
  const assistantMessage = createAssistantPlaceholderMessage({
    session: record.session,
    parentID: input.parentID,
    agent: input.agent,
    model: input.model,
    mode: input.mode,
    variant: input.variant
  });
  record.messages.push(assistantMessage);
  await publishMessageUpdated(record.session, assistantMessage);
  return assistantMessage;
}

async function executeAssistantTurn(
  record: StoredSessionRecord,
  assistantMessage: MessageV2.AssistantWithParts,
  input: {
    execute(observer: ReturnType<typeof createAssistantExecutionObserver>): Promise<SessionExecutionResult>;
    fallback: {
      agent: string;
      model: SessionResolvedModel;
    };
    onFinalized?(execution: SessionExecutionResult): Promise<void>;
    pendingToolRuntimeResumeStore?: SessionLocalPendingToolRuntimeResumeStore;
    pendingShellRuntimeResumeStore?: SessionLocalPendingShellRuntimeResumeStore;
  }
) {
  const execution = await input.execute(
    createAssistantExecutionObserver(
      record,
      assistantMessage,
      input.pendingToolRuntimeResumeStore,
      input.pendingShellRuntimeResumeStore
    )
  );
  const finalized = await finalizeAssistantExecution(record, assistantMessage, execution, input.fallback);
  await input.onFinalized?.(execution);
  return finalized;
}

function upsertAssistantToolPart(message: MessageV2.AssistantWithParts, part: MessageV2.ToolPart) {
  const index = message.parts.findIndex((item) => item.type === "tool" && item.callID === part.callID);
  if (index >= 0) {
    message.parts[index] = part;
    return part;
  }

  message.parts.push(part);
  return part;
}

function createAssistantMessageShellPendingToolPersistence(
  record: StoredSessionRecord,
  message: MessageV2.AssistantWithParts,
  pendingToolRuntimeResumeStore?: SessionLocalPendingToolRuntimeResumeStore,
  pendingShellRuntimeResumeStore?: SessionLocalPendingShellRuntimeResumeStore
): SessionShellPendingToolPersistence {
  return {
    async persistPendingTool(input) {
      if (!isTrackedAssistantMessage(record, message)) {
        return;
      }

      const next = {
        id: PartID.ascending(),
        sessionID: message.info.sessionID,
        messageID: message.info.id,
        ...input.pendingTool
      } satisfies MessageV2.ToolPart;
      const part = upsertAssistantToolPart(message, next);
      syncPendingToolRuntimeResumeStoreWithToolPart(pendingToolRuntimeResumeStore, part);
      syncPendingShellRuntimeResumeStoreWithToolPart(pendingShellRuntimeResumeStore, part);
      record.session.time.updated = Date.now();
      await publishPartUpdated(record.session, part);
    }
  };
}

function createAbortedSubtaskToolPart(
  item: Extract<SessionContinuationItem, { kind: "subtask" }>,
  message: MessageV2.AssistantWithParts,
  abortedAt: number
): MessageV2.ToolPart {
  const existing = item.tool;
  return {
    id: existing?.id ?? PartID.ascending(),
    sessionID: message.info.sessionID,
    messageID: message.info.id,
    type: "tool",
    callID: existing?.callID ?? `abort_${PartID.ascending()}`,
    tool: "task",
    state: {
      status: "error",
      input: {
        prompt: item.subtask.prompt,
        description: item.subtask.description,
        subagent_type: item.subtask.agent,
        command: item.subtask.command,
        subtask_part_id: item.subtask.id
      },
      error: `Inline subtask for "${item.subtask.agent}" was aborted.`,
      metadata: {
        subtask: item.subtask.description
      },
      time: {
        start: existing?.state.status === "running" ? existing.state.time.start : message.info.time.created,
        end: abortedAt
      }
    }
  };
}

function createAbortedPendingToolPart(
  tool: MessageV2.ToolPart,
  message: MessageV2.AssistantWithParts,
  abortedAt: number
): MessageV2.ToolPart {
  const strategy = resolvePendingToolContinuationStrategy(tool);
  const next = createErroredPendingToolPart(
    tool,
    resolvePendingToolStartTime(tool, message.info.time.created),
    abortedAt,
    strategy,
    "abort"
  );
  const shellAwareNext =
    isPendingShellContinuationTool(tool, strategy) && next.state.status === "error"
      ? {
          ...next,
          state: {
            ...next.state,
            metadata: collectPendingShellRuntimeResumeMetadata(tool, strategy, {
              shellStateStatus: "aborted",
              runtimeStateStatus: "aborted"
            })
          }
        }
      : next;

  return {
    id: tool.id,
    sessionID: message.info.sessionID,
    messageID: message.info.id,
    ...shellAwareNext
  };
}

function createAbortStepFinishPart(
  sessionID: SessionID,
  messageID: MessageID,
  abortedAt: number,
  source: "prompt" | "command"
): MessageV2.StepFinishPart {
  return {
    id: PartID.ascending(),
    sessionID,
    messageID,
    type: "step-finish",
    reason: "abort",
    snapshot: `inline:${source}:${sessionID}:abort`,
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
}

async function finalizeAssistantExecution(
  record: StoredSessionRecord,
  assistantMessage: MessageV2.AssistantWithParts,
  execution: SessionExecutionResult,
  fallback: {
    agent: string;
    model: SessionResolvedModel;
  }
) {
  if (!isTrackedAssistantMessage(record, assistantMessage)) {
    return cloneValue(assistantMessage);
  }

  finalizeAssistantMessage(assistantMessage, {
    session: record.session,
    agent: execution.agent ?? fallback.agent,
    model: execution.model ?? fallback.model,
    text: execution.text,
    mode: execution.mode,
    finish: execution.finish,
    variant: execution.variant,
    executionParts: execution.parts
  });
  record.session = applyExecutionArtifacts(
    record.session,
    record.messages,
    assistantMessage.info.time.completed ?? assistantMessage.info.time.created,
    execution
  );
  await publishMessageUpdated(record.session, assistantMessage);
  if (execution.diff && execution.diff.length > 0) {
    await publishSessionDiff(record.session, execution.diff);
  }
  await publishSessionUpdated(record.session);

  return cloneValue(assistantMessage);
}

function createAssistantExecutionObserver(
  record: StoredSessionRecord,
  message: MessageV2.AssistantWithParts,
  pendingToolRuntimeResumeStore?: SessionLocalPendingToolRuntimeResumeStore,
  pendingShellRuntimeResumeStore?: SessionLocalPendingShellRuntimeResumeStore
) {
  return {
    appendPart: async (part: SessionExecutionPartSeed) => {
      if (!isTrackedAssistantMessage(record, message)) {
        return;
      }

      const next = materializeExecutionPart(message.info.sessionID, message.info.id, part);
      const stored =
        next.type === "tool"
          ? (() => {
              const existing = message.parts.find(
                (item): item is MessageV2.ToolPart => item.type === "tool" && item.callID === next.callID
              );
              return upsertAssistantToolPart(message, {
                ...next,
                id: existing?.id ?? next.id
              });
            })()
          : next;
      if (stored.type === "tool") {
        // Tool appends may upgrade a previously persisted pending tool in-place.
        syncPendingToolRuntimeResumeStoreWithToolPart(pendingToolRuntimeResumeStore, stored, "write", record.session);
        syncPendingShellRuntimeResumeStoreWithToolPart(pendingShellRuntimeResumeStore, stored);
      } else {
        message.parts.push(stored);
      }
      record.session.time.updated = Date.now();
      await publishPartUpdated(record.session, stored);
    },
    replaceToolPart: async (callID: string, part: Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">) => {
      if (!isTrackedAssistantMessage(record, message)) {
        return;
      }

      const index = message.parts.findIndex(
        (item) => item.type === "tool" && item.callID === callID
      );
      if (index < 0) {
        return;
      }

      const existing = message.parts[index];
      const next = {
        ...part,
        id: existing?.id ?? PartID.ascending(),
        sessionID: message.info.sessionID,
        messageID: message.info.id
      } satisfies MessageV2.ToolPart;

      message.parts[index] = next;

      syncPendingToolRuntimeResumeStoreWithToolPart(pendingToolRuntimeResumeStore, next, "write", record.session);
      syncPendingShellRuntimeResumeStoreWithToolPart(pendingShellRuntimeResumeStore, next);
      record.session.time.updated = Date.now();
      await publishPartUpdated(record.session, next);
    }
  };
}

function isTrackedAssistantMessage(record: StoredSessionRecord, message: MessageV2.AssistantWithParts) {
  return record.messages.some((item) => item.info.role === "assistant" && item.info.id === message.info.id);
}

function materializeExecutionParts(
  sessionID: SessionID,
  messageID: MessageID,
  text: string,
  start: number,
  end: number,
  seeds?: SessionExecutionPartSeed[]
) {
  const parts: MessageV2.Part[] = (seeds ?? []).map((part) => materializeExecutionPart(sessionID, messageID, part));

  const hasTextPart = parts.some((part) => part.type === "text");
  if (!hasTextPart && text.trim().length > 0) {
    parts.unshift(createTextPart(sessionID, messageID, text, start, end));
  }

  return parts;
}

function materializeExecutionPart(
  sessionID: SessionID,
  messageID: MessageID,
  part: SessionExecutionPartSeed
): MessageV2.Part {
  const id = PartID.ascending();

  switch (part.type) {
    case "text":
    case "reasoning":
    case "step-start":
    case "step-finish":
    case "tool":
    case "patch":
      return {
        ...part,
        id,
        sessionID,
        messageID
      };
    default:
      return assertNever(part);
  }
}

function createStoredFileParts(
  sessionID: SessionID,
  messageID: MessageID,
  parts: SessionRouteContract.CommandBody["parts"]
): MessageV2.FilePart[] {
  return (parts ?? []).map((part) => ({
    ...part,
    id: PartID.ascending(),
    sessionID,
    messageID
  }));
}

function createTextPart(
  sessionID: SessionID,
  messageID: MessageID,
  text: string,
  start: number,
  end: number,
  metadata?: Record<string, unknown>
): MessageV2.TextPart {
  return {
    id: PartID.ascending(),
    sessionID,
    messageID,
    type: "text",
    text,
    synthetic: true,
    ...(metadata ? { metadata } : {}),
    time: {
      start,
      end
    }
  };
}

function ensureAvailableMessageID(messages: MessageV2.WithParts[], preferred?: MessageID) {
  if (preferred && !messages.some((message) => message.info.id === preferred)) {
    return preferred;
  }

  return MessageID.ascending();
}

function resolveCommandModel(model?: string): SessionResolvedModel {
  if (!model || model.trim().length === 0) {
    return DEFAULT_MODEL;
  }

  const normalized = model.trim();
  const slashIndex = normalized.indexOf("/");
  const colonIndex = normalized.indexOf(":");
  const separatorIndex = [slashIndex, colonIndex].filter((index) => index > 0).sort((left, right) => left - right)[0];

  if (separatorIndex && separatorIndex < normalized.length - 1) {
    return {
      providerID: ProviderID.make(normalized.slice(0, separatorIndex)),
      modelID: ModelID.make(normalized.slice(separatorIndex + 1))
    };
  }

  return {
    providerID: DEFAULT_MODEL.providerID,
    modelID: ModelID.make(normalized)
  };
}

function formatCommandInvocation(command: string, argumentsText: string) {
  const trimmedArguments = argumentsText.trim();
  if (trimmedArguments.length === 0) {
    return `/${command}`;
  }

  return `/${command} ${trimmedArguments}`;
}

function tagCommandPromptParts(parts: SessionPrompt.PartInput[], command: string, argumentsText: string) {
  return parts.map((part) => {
    if (part.type !== "text") {
      return part;
    }

    return {
      ...part,
      metadata: {
        ...(part.metadata ?? {}),
        source: "command",
        command,
        arguments: argumentsText
      }
    };
  });
}

function createPromptParts(
  sessionID: SessionID,
  messageID: MessageID,
  parts: SessionPrompt.PartInput[]
): MessageV2.Part[] {
  return parts.map((part) => {
    const id = part.id ? PartID.make(part.id) : PartID.ascending();

    switch (part.type) {
      case "text":
        return {
          ...part,
          id,
          sessionID,
          messageID
        };
      case "file":
        return {
          ...part,
          id,
          sessionID,
          messageID
        };
      case "agent":
        return {
          ...part,
          id,
          sessionID,
          messageID
        };
      case "subtask":
        return {
          ...part,
          id,
          sessionID,
          messageID
        };
      default:
        return assertNever(part);
    }
  });
}

function mergePermissionRules(existing: Permission.Ruleset, incoming: Permission.Ruleset) {
  const merged = [...existing];

  for (const rule of incoming) {
    const duplicate = merged.some(
      (item) =>
        item.permission === rule.permission &&
        item.pattern === rule.pattern &&
        item.action === rule.action
    );

    if (!duplicate) {
      merged.push(rule);
    }
  }

  return merged;
}

function sortMessagesAsc(messages: MessageV2.WithParts[]) {
  return [...messages].sort(
    (left, right) => left.info.time.created - right.info.time.created || compareIdsAsc(left.info.id, right.info.id)
  );
}

function sortMessagesDesc(messages: MessageV2.WithParts[]) {
  return [...messages].sort(
    (left, right) => right.info.time.created - left.info.time.created || compareIdsDesc(left.info.id, right.info.id)
  );
}

function compareIdsAsc(left: string, right: string) {
  if (left === right) {
    return 0;
  }

  return left < right ? -1 : 1;
}

function compareIdsDesc(left: string, right: string) {
  return compareIdsAsc(right, left);
}

function slugify(input: string) {
  return input
    .trim()
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function cloneValue<Value>(value: Value): Value {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }

  return JSON.parse(JSON.stringify(value)) as Value;
}

function assertNever(value: never): never {
  throw new Error(`Unsupported prompt part: ${JSON.stringify(value)}`);
}
