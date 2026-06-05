import type { Artifact } from "@engram/shared-types";
import type { JsonObject, TaskState } from "@engram/shared-types";

import type {
  GatewayTaskEventListResponse,
  GatewayTaskEventRecord,
  GatewayTaskEventSource,
  GatewayTaskEventStoreSummary
} from "./gateway-api-types.js";
import type { GatewayEnvironment } from "./main.js";

type GatewayTaskEventHubOptions = {
  maxEventsPerTask?: number;
};

type GatewayTaskEventQuery = {
  after?: number;
  limit?: number;
};

type GatewayTaskEventEmitInput = {
  taskId: string;
  sessionId: string;
  source: GatewayTaskEventSource;
  type: string;
  message: string;
  createdAt?: string;
  terminal?: boolean;
  data?: JsonObject;
  key?: string;
};

type GatewayTaskEventArtifactEntry = {
  key: string;
  event: GatewayTaskEventRecord;
};

type GatewayTaskEventArtifactPayload = {
  version: 1;
  taskId: string;
  latestSequence: number;
  terminal: boolean;
  truncated: boolean;
  events: GatewayTaskEventArtifactEntry[];
};

type GatewayTaskEventLedger = {
  taskId: string;
  artifactId: string;
  nextSequence: number;
  terminal: boolean;
  truncated: boolean;
  persisted: boolean;
  events: GatewayTaskEventRecord[];
  entries: GatewayTaskEventArtifactEntry[];
  seenKeys: Set<string>;
};

type GatewayTaskEventSubscriber = (event: GatewayTaskEventRecord) => void;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function toJsonObject(value: Record<string, string | number | boolean> | JsonObject | undefined): JsonObject | undefined {
  if (!value) {
    return undefined;
  }

  return value as JsonObject;
}

function normalizeNonNegativeInteger(value: number | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }

  const normalized = Math.trunc(value);
  return normalized >= 0 ? normalized : undefined;
}

function isTerminalTask(task: TaskState): boolean {
  return task.status === "completed" || task.status === "failed" || task.status === "cancelled";
}

function deriveDefaultSeenKey(event: GatewayTaskEventRecord): string {
  const parts = [
    event.source,
    event.type,
    event.createdAt,
    event.message,
    JSON.stringify(event.data ?? {})
  ];
  return parts.join("|");
}

function parseArtifactPayload(raw: string): GatewayTaskEventArtifactPayload | undefined {
  const parsed = JSON.parse(raw) as Partial<GatewayTaskEventArtifactPayload> | undefined;
  if (!isObject(parsed) || parsed.version !== 1 || typeof parsed.taskId !== "string" || !Array.isArray(parsed.events)) {
    return undefined;
  }

  const latestSequence = normalizeNonNegativeInteger(
    typeof parsed.latestSequence === "number" ? parsed.latestSequence : undefined
  ) ?? 0;

  const events = parsed.events.flatMap((entry) => {
    if (!isObject(entry) || typeof entry.key !== "string" || !isObject(entry.event)) {
      return [];
    }

    const event = entry.event;
    if (
      typeof event.id !== "string" ||
      typeof event.taskId !== "string" ||
      typeof event.sessionId !== "string" ||
      typeof event.sequence !== "number" ||
      typeof event.source !== "string" ||
      typeof event.type !== "string" ||
      typeof event.message !== "string" ||
      typeof event.createdAt !== "string"
    ) {
      return [];
    }

    const normalizedEvent: GatewayTaskEventRecord = {
      id: event.id,
      taskId: event.taskId,
      sessionId: event.sessionId,
      sequence: event.sequence,
      source: event.source as GatewayTaskEventSource,
      type: event.type,
      message: event.message,
      createdAt: event.createdAt
    };

    if (typeof event.terminal === "boolean") {
      normalizedEvent.terminal = event.terminal;
    }

    if (isObject(event.data)) {
      normalizedEvent.data = event.data as JsonObject;
    }

    return [{
      key: entry.key,
      event: normalizedEvent
    }];
  });

  return {
    version: 1,
    taskId: parsed.taskId,
    latestSequence,
    terminal: Boolean(parsed.terminal),
    truncated: Boolean(parsed.truncated),
    events
  };
}

export class GatewayTaskEventHub {
  private readonly ledgers = new Map<string, GatewayTaskEventLedger>();
  private readonly subscribers = new Map<string, Set<GatewayTaskEventSubscriber>>();
  private readonly maxEventsPerTask: number;

  constructor(
    private readonly env: GatewayEnvironment,
    options: GatewayTaskEventHubOptions = {}
  ) {
    this.maxEventsPerTask = options.maxEventsPerTask ?? 200;
    this.env.taskEventHub = this;
    this.env.issueAuditor.setEventHub(this);
  }

  async emit(input: GatewayTaskEventEmitInput): Promise<GatewayTaskEventRecord> {
    const ledger = await this.ensureLedger(input.taskId);
    const seenKey = input.key ?? [
      input.source,
      input.type,
      input.createdAt ?? this.env.clock.now(),
      input.message,
      JSON.stringify(input.data ?? {})
    ].join("|");

    const existing = this.findExistingEvent(ledger, seenKey);
    if (existing) {
      return existing;
    }

    const event: GatewayTaskEventRecord = {
      id: this.env.ids.next("task_event"),
      taskId: input.taskId,
      sessionId: input.sessionId,
      sequence: ledger.nextSequence,
      source: input.source,
      type: input.type,
      message: input.message,
      createdAt: input.createdAt ?? this.env.clock.now()
    };

    if (typeof input.terminal === "boolean") {
      event.terminal = input.terminal;
    }

    if (input.data) {
      event.data = input.data;
    }

    this.appendEvent(ledger, seenKey, event);
    await this.persistLedger(input.taskId);
    this.broadcast(event);

    return event;
  }

  async ingestTask(task: TaskState): Promise<void> {
    const ledger = await this.ensureLedger(task.id);
    const timeline = await this.env.sessionStore.listTimeline({
      taskId: task.id
    });

    for (const event of timeline) {
      const payload = toJsonObject(isObject(event.metadata) ? event.metadata as JsonObject : undefined);
      const key = `timeline:${event.id}`;
      const record: GatewayTaskEventRecord = {
        id: this.env.ids.next("task_event"),
        taskId: task.id,
        sessionId: task.sessionId,
        sequence: ledger.nextSequence,
        source: "timeline",
        type: `timeline.${event.eventType}`,
        message: event.message,
        createdAt: event.createdAt
      };
      if (payload) {
        record.data = payload;
      }
      this.appendIfMissing(ledger, key, record);
    }

    const executionEvents = task.lastExecutionResult?.events ?? [];
    for (const event of executionEvents) {
      const key = [
        "execution",
        task.lastExecutionResult?.runId ?? "execution",
        event.timestamp,
        event.type,
        event.message
      ].join(":");
      const record: GatewayTaskEventRecord = {
        id: this.env.ids.next("task_event"),
        taskId: task.id,
        sessionId: task.sessionId,
        sequence: ledger.nextSequence,
        source: "execution",
        type: `execution.${event.type}`,
        message: event.message,
        createdAt: event.timestamp
      };
      if (event.data) {
        record.data = event.data;
      }
      this.appendIfMissing(ledger, key, record);
    }

    if (task.result) {
      const key = `task_result:${task.result.id}`;
      const record: GatewayTaskEventRecord = {
        id: this.env.ids.next("task_event"),
        taskId: task.id,
        sessionId: task.sessionId,
        sequence: ledger.nextSequence,
        source: "task_result",
        type: "task.result",
        message: task.result.summary,
        createdAt: task.result.completedAt,
        terminal: isTerminalTask(task)
      };

      const data: JsonObject = {
        status: task.result.status,
        artifactCount: task.result.artifactIds.length,
        memoryRecordCount: task.result.memoryRecordIds.length
      };

      if (task.result.finalResponse) {
        data.finalResponse = task.result.finalResponse;
      }

      record.data = data;
      this.appendIfMissing(ledger, key, record);
    }

    if (isTerminalTask(task)) {
      ledger.terminal = true;
    }

    await this.persistLedger(task.id);
  }

  async list(taskId: string, query: GatewayTaskEventQuery = {}): Promise<GatewayTaskEventListResponse> {
    await this.syncWithTask(taskId);
    const ledger = await this.ensureLedger(taskId);
    const after = normalizeNonNegativeInteger(query.after) ?? 0;
    const limit = normalizeNonNegativeInteger(query.limit);
    const filtered = ledger.events.filter((event) => event.sequence > after);
    const events = typeof limit === "number" ? filtered.slice(-limit) : filtered;

    return {
      taskId,
      latestSequence: ledger.nextSequence - 1,
      terminal: ledger.terminal,
      truncated: ledger.truncated,
      persisted: ledger.persisted,
      subscriberCount: this.subscribers.get(taskId)?.size ?? 0,
      artifactId: ledger.artifactId,
      events
    };
  }

  async subscribe(
    taskId: string,
    listener: GatewayTaskEventSubscriber
  ): Promise<{
    snapshot: GatewayTaskEventListResponse;
    unsubscribe(): void;
  }> {
    const subscribers = this.subscribers.get(taskId) ?? new Set<GatewayTaskEventSubscriber>();
    const bufferedEvents: GatewayTaskEventRecord[] = [];
    let buffering = true;
    const wrappedListener: GatewayTaskEventSubscriber = (event) => {
      if (buffering) {
        bufferedEvents.push(event);
        return;
      }

      listener(event);
    };
    subscribers.add(wrappedListener);
    this.subscribers.set(taskId, subscribers);

    let snapshot: GatewayTaskEventListResponse;
    try {
      snapshot = await this.list(taskId);
    } catch (error) {
      subscribers.delete(wrappedListener);
      if (subscribers.size === 0) {
        this.subscribers.delete(taskId);
      }
      throw error;
    }

    buffering = false;
    for (const event of bufferedEvents) {
      if (event.sequence > snapshot.latestSequence) {
        listener(event);
      }
    }

    return {
      snapshot,
      unsubscribe: () => {
        const current = this.subscribers.get(taskId);
        if (!current) {
          return;
        }
        current.delete(wrappedListener);
        if (current.size === 0) {
          this.subscribers.delete(taskId);
        }
      }
    };
  }

  inspect(taskIds?: Iterable<string>): GatewayTaskEventStoreSummary {
    const allowedTaskIds = taskIds ? new Set(taskIds) : undefined;
    const ledgers = allowedTaskIds
      ? [...this.ledgers.values()].filter((ledger) => allowedTaskIds.has(ledger.taskId))
      : [...this.ledgers.values()];
    const activeSubscriberCount = [...this.subscribers.entries()].reduce((count, [taskId, entry]) => {
      if (allowedTaskIds && !allowedTaskIds.has(taskId)) {
        return count;
      }

      return count + entry.size;
    }, 0);
    const liveTaskCount = ledgers.filter((ledger) => !ledger.terminal && ledger.events.length > 0).length;
    const persistedLogCount = ledgers.filter((ledger) => ledger.persisted).length;

    return {
      trackedTaskCount: ledgers.length,
      persistedLogCount,
      activeSubscriberCount,
      liveTaskCount
    };
  }

  private async syncWithTask(taskId: string): Promise<void> {
    const task = await this.env.sessionStore.getTask(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }

    await this.ingestTask(task);
  }

  private findExistingEvent(ledger: GatewayTaskEventLedger, key: string): GatewayTaskEventRecord | undefined {
    if (!ledger.seenKeys.has(key)) {
      return undefined;
    }

    return ledger.entries.find((entry) => entry.key === key)?.event;
  }

  private appendIfMissing(ledger: GatewayTaskEventLedger, key: string, event: GatewayTaskEventRecord) {
    if (ledger.seenKeys.has(key)) {
      return;
    }

    this.appendEvent(ledger, key, event);
    this.broadcast(event);
  }

  private appendEvent(ledger: GatewayTaskEventLedger, key: string, event: GatewayTaskEventRecord) {
    ledger.seenKeys.add(key);
    event.sequence = ledger.nextSequence;
    ledger.nextSequence += 1;
    ledger.entries.push({
      key,
      event
    });
    ledger.events.push(event);

    if (event.terminal) {
      ledger.terminal = true;
    }

    const overflow = ledger.events.length - this.maxEventsPerTask;
    if (overflow > 0) {
      ledger.truncated = true;
      ledger.events.splice(0, overflow);
      ledger.entries.splice(0, overflow);
    }
  }

  private broadcast(event: GatewayTaskEventRecord) {
    const subscribers = this.subscribers.get(event.taskId);
    if (!subscribers || subscribers.size === 0) {
      return;
    }

    for (const subscriber of subscribers) {
      subscriber(event);
    }
  }

  private createArtifactId(taskId: string): string {
    return `${taskId}:gateway-event-log`;
  }

  private async ensureLedger(taskId: string): Promise<GatewayTaskEventLedger> {
    const existing = this.ledgers.get(taskId);
    if (existing) {
      return existing;
    }

    const artifactId = this.createArtifactId(taskId);
    const artifact = await this.env.artifactStore.get(artifactId);
    if (artifact?.content) {
      const payload = parseArtifactPayload(artifact.content);
      if (payload) {
        const ledger: GatewayTaskEventLedger = {
          taskId,
          artifactId,
          nextSequence: Math.max(payload.latestSequence + 1, payload.events.length + 1),
          terminal: payload.terminal,
          truncated: payload.truncated,
          persisted: true,
          events: payload.events.map((entry) => entry.event),
          entries: payload.events,
          seenKeys: new Set(payload.events.map((entry) => entry.key))
        };
        this.ledgers.set(taskId, ledger);
        return ledger;
      }
    }

    const ledger: GatewayTaskEventLedger = {
      taskId,
      artifactId,
      nextSequence: 1,
      terminal: false,
      truncated: false,
      persisted: false,
      events: [],
      entries: [],
      seenKeys: new Set<string>()
    };
    this.ledgers.set(taskId, ledger);
    return ledger;
  }

  private async persistLedger(taskId: string): Promise<void> {
    const ledger = await this.ensureLedger(taskId);
    const task = await this.env.sessionStore.getTask(taskId);
    if (!task) {
      return;
    }

    const existing = await this.env.artifactStore.get(ledger.artifactId);
    const now = this.env.clock.now();
    const payload: GatewayTaskEventArtifactPayload = {
      version: 1,
      taskId,
      latestSequence: ledger.nextSequence - 1,
      terminal: ledger.terminal,
      truncated: ledger.truncated,
      events: ledger.entries
    };

    const artifact: Artifact = {
      id: ledger.artifactId,
      kind: "log",
      scope: "task",
      label: "gateway task event log",
      taskId,
      sessionId: task.sessionId,
      mimeType: "application/json",
      content: JSON.stringify(payload, null, 2),
      metadata: {
        gatewayTaskEventLog: true,
        eventCount: ledger.events.length,
        truncated: ledger.truncated,
        terminal: ledger.terminal,
        latestSequence: payload.latestSequence
      },
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    };

    if (task.threadId) {
      artifact.threadId = task.threadId;
    }
    if (task.workspaceId) {
      artifact.workspaceId = task.workspaceId;
    }
    if (task.currentExecutionRunId) {
      artifact.executionRunId = task.currentExecutionRunId;
    }

    await this.env.artifactStore.upsert(artifact);
    ledger.persisted = true;
  }
}
