import type {
  LearningRecord,
  LearningRecordQuery,
  LearningWorkflowEvent,
  LearningWorkflowEventQuery
} from "./learning-types.js";
import type { LearningStore } from "./learning-store.js";
import { createInMemoryLearningStore } from "./learning-store-memory.js";

type LearningStorePartialPayload = {
  items?: unknown[];
  records?: unknown[];
};

type LearningStoreCandidate = LearningStore | {
  get?(id: string): Promise<unknown>;
  getRecord?(id: string): Promise<unknown>;
  list?(query?: Record<string, unknown>): Promise<unknown[] | LearningStorePartialPayload>;
  listRecords?(query?: Record<string, unknown>): Promise<unknown[] | LearningStorePartialPayload>;
  upsert?(record: unknown): Promise<unknown>;
  appendEvent?(event: unknown): Promise<void>;
  listEvents?(query?: Record<string, unknown>): Promise<unknown[]>;
};

const compatibilityStoreCache = new WeakMap<object, LearningStore>();
const COMPAT_WORKFLOW_SHADOW_KEY = "platformLearningWorkflowEventShadow";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isLearningRecord(value: unknown): value is LearningRecord {
  return isObject(value)
    && typeof value.id === "string"
    && typeof value.kind === "string"
    && typeof value.title === "string"
    && typeof value.summary === "string"
    && isObject(value.ownership)
    && isObject(value.approval)
    && isObject(value.evidence)
    && "content" in value;
}

function isLearningWorkflowEvent(value: unknown): value is LearningWorkflowEvent {
  return isObject(value)
    && typeof value.id === "string"
    && typeof value.recordId === "string"
    && typeof value.recordKind === "string"
    && typeof value.eventType === "string"
    && typeof value.toStatus === "string"
    && typeof value.approvalStatus === "string"
    && isObject(value.ownership)
    && typeof value.createdAt === "string";
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function readWorkflowShadow(record: LearningRecord | undefined): LearningWorkflowEvent[] {
  const raw = record?.metadata?.[COMPAT_WORKFLOW_SHADOW_KEY];
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((event): event is LearningWorkflowEvent => isLearningWorkflowEvent(event));
}

function withWorkflowShadow(
  record: LearningRecord,
  events: LearningWorkflowEvent[]
): LearningRecord {
  const nextEvents = [...events]
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  return {
    ...record,
    metadata: {
      ...(record.metadata ?? {}),
      [COMPAT_WORKFLOW_SHADOW_KEY]: cloneJson(nextEvents)
    }
  };
}

function extractPayloadItems(payload: unknown): unknown[] {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (!isObject(payload)) {
    return [];
  }
  if (Array.isArray(payload.items)) {
    return payload.items;
  }
  if (Array.isArray(payload.records)) {
    return payload.records;
  }
  return [];
}

function applyLimit<T>(items: T[], limit: number | undefined): T[] {
  return typeof limit === "number" && limit >= 0 ? items.slice(0, limit) : items;
}

function matchesOwner(
  primary: LearningRecord["ownership"]["primary"],
  ownerKind: LearningRecordQuery["ownerKind"] | LearningWorkflowEventQuery["ownerKind"],
  ownerId: LearningRecordQuery["ownerId"] | LearningWorkflowEventQuery["ownerId"]
): boolean {
  if (ownerKind && primary.kind !== ownerKind) {
    return false;
  }
  if (ownerId && primary.id !== ownerId) {
    return false;
  }
  return true;
}

function matchesLearningRecord(record: LearningRecord, query: LearningRecordQuery): boolean {
  if (query.ids && query.ids.length > 0 && !query.ids.includes(record.id)) {
    return false;
  }
  if (query.kinds && query.kinds.length > 0 && !query.kinds.includes(record.kind)) {
    return false;
  }
  if (query.statuses && query.statuses.length > 0 && !query.statuses.includes(record.status)) {
    return false;
  }
  if (query.approvalStatuses && query.approvalStatuses.length > 0 && !query.approvalStatuses.includes(record.approval.status)) {
    return false;
  }
  if (!matchesOwner(record.ownership.primary, query.ownerKind, query.ownerId)) {
    return false;
  }
  if (query.workspaceId && record.ownership.workspaceId !== query.workspaceId) {
    return false;
  }
  if (query.sessionId && record.ownership.sessionId !== query.sessionId) {
    return false;
  }
  if (query.threadId && record.ownership.threadId !== query.threadId) {
    return false;
  }
  if (query.taskId && record.ownership.taskId !== query.taskId) {
    return false;
  }
  if (query.skillId && record.ownership.skillId !== query.skillId) {
    return false;
  }
  if (
    query.timelineEventId
    && !record.ownership.timelineEventIds.includes(query.timelineEventId)
    && !record.evidence.timelineEventIds.includes(query.timelineEventId)
  ) {
    return false;
  }
  if (query.tags && query.tags.length > 0) {
    const required = new Set(query.tags);
    if (!record.tags.some((tag) => required.has(tag))) {
      return false;
    }
  }
  return true;
}

function matchesLearningWorkflowEvent(
  event: LearningWorkflowEvent,
  query: LearningWorkflowEventQuery
): boolean {
  if (query.recordId && event.recordId !== query.recordId) {
    return false;
  }
  if (query.recordKind && event.recordKind !== query.recordKind) {
    return false;
  }
  if (query.eventTypes && query.eventTypes.length > 0 && !query.eventTypes.includes(event.eventType)) {
    return false;
  }
  if (!matchesOwner(event.ownership.primary, query.ownerKind, query.ownerId)) {
    return false;
  }
  if (query.workspaceId && event.ownership.workspaceId !== query.workspaceId) {
    return false;
  }
  if (query.sessionId && event.ownership.sessionId !== query.sessionId) {
    return false;
  }
  if (query.threadId && event.ownership.threadId !== query.threadId) {
    return false;
  }
  if (query.taskId && event.ownership.taskId !== query.taskId) {
    return false;
  }
  if (query.skillId && event.ownership.skillId !== query.skillId) {
    return false;
  }
  if (query.timelineEventId && !event.ownership.timelineEventIds.includes(query.timelineEventId)) {
    return false;
  }
  return true;
}

export function isOperationalLearningStore(store: unknown): store is LearningStore {
  return isObject(store)
    && typeof store.get === "function"
    && typeof store.upsert === "function"
    && typeof store.list === "function"
    && typeof store.appendEvent === "function"
    && typeof store.listEvents === "function";
}

async function readBaseRecord(
  store: LearningStoreCandidate,
  id: string
): Promise<LearningRecord | undefined> {
  const candidate = store as {
    getRecord?: (id: string) => Promise<unknown>;
    get?: (id: string) => Promise<unknown>;
  };
  const payload = typeof candidate.getRecord === "function"
    ? await candidate.getRecord(id)
    : typeof candidate.get === "function"
      ? await candidate.get(id)
      : undefined;
  return isLearningRecord(payload) ? payload : undefined;
}

async function readBaseRecords(
  store: LearningStoreCandidate,
  query: LearningRecordQuery = {}
): Promise<LearningRecord[]> {
  const candidate = store as {
    listRecords?: (query?: Record<string, unknown>) => Promise<unknown[] | LearningStorePartialPayload>;
    list?: (query?: Record<string, unknown>) => Promise<unknown[] | LearningStorePartialPayload>;
  };
  const payload = typeof candidate.listRecords === "function"
    ? await candidate.listRecords(query as Record<string, unknown>)
    : typeof candidate.list === "function"
      ? await candidate.list(query as Record<string, unknown>)
      : [];
  return extractPayloadItems(payload)
    .filter((record): record is LearningRecord => isLearningRecord(record))
    .filter((record) => matchesLearningRecord(record, query));
}

async function readBaseEvents(
  store: LearningStoreCandidate,
  query: LearningWorkflowEventQuery = {}
): Promise<LearningWorkflowEvent[]> {
  if (typeof store.listEvents !== "function") {
    return [];
  }

  const payload = await store.listEvents(query as Record<string, unknown>);
  return extractPayloadItems(payload)
    .filter((event): event is LearningWorkflowEvent => isLearningWorkflowEvent(event))
    .filter((event) => matchesLearningWorkflowEvent(event, query));
}

async function readShadowEventsFromBase(
  store: LearningStoreCandidate,
  query: LearningWorkflowEventQuery = {}
): Promise<LearningWorkflowEvent[]> {
  if (query.recordId) {
    const record = await readBaseRecord(store, query.recordId);
    return readWorkflowShadow(record).filter((event) => matchesLearningWorkflowEvent(event, query));
  }

  const records = await readBaseRecords(store, {
    ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
    ...(query.sessionId ? { sessionId: query.sessionId } : {}),
    ...(query.threadId ? { threadId: query.threadId } : {}),
    ...(query.taskId ? { taskId: query.taskId } : {}),
    ...(query.skillId ? { skillId: query.skillId } : {}),
    limit: 200
  });
  return records
    .flatMap((record) => readWorkflowShadow(record))
    .filter((event) => matchesLearningWorkflowEvent(event, query));
}

function mergeRecords(
  base: LearningRecord[],
  overlay: LearningRecord[],
  query: LearningRecordQuery = {}
): LearningRecord[] {
  const merged = new Map<string, LearningRecord>();
  for (const record of base) {
    merged.set(record.id, record);
  }
  for (const record of overlay) {
    merged.set(record.id, record);
  }

  return applyLimit(
    [...merged.values()]
      .filter((record) => matchesLearningRecord(record, query))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
    query.limit
  );
}

function mergeEvents(
  base: LearningWorkflowEvent[],
  overlay: LearningWorkflowEvent[],
  query: LearningWorkflowEventQuery = {}
): LearningWorkflowEvent[] {
  const merged = new Map<string, LearningWorkflowEvent>();
  for (const event of base) {
    merged.set(event.id, event);
  }
  for (const event of overlay) {
    merged.set(event.id, event);
  }

  return applyLimit(
    [...merged.values()]
      .filter((event) => matchesLearningWorkflowEvent(event, query))
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt)),
    query.limit
  );
}

export function ensureOperationalLearningStore(
  store: LearningStoreCandidate | undefined
): LearningStore | undefined {
  if (!store) {
    return undefined;
  }
  if (isOperationalLearningStore(store)) {
    return store;
  }
  if (!isObject(store)) {
    return undefined;
  }

  const cached = compatibilityStoreCache.get(store);
  if (cached) {
    return cached;
  }

  const overlay = createInMemoryLearningStore();
  const baseUpsert = (store as { upsert?: (record: unknown) => Promise<unknown> }).upsert;
  const compatible: LearningStore = {
    async get(id) {
      const overlayRecord = await overlay.get(id);
      if (overlayRecord) {
        return overlayRecord;
      }
      return readBaseRecord(store, id);
    },
    async upsert(record) {
      const existing = (await overlay.get(record.id)) ?? await readBaseRecord(store, record.id);
      const nextRecord = withWorkflowShadow(record, readWorkflowShadow(existing));
      await overlay.upsert(nextRecord);
      if (typeof baseUpsert === "function") {
        try {
          const payload = await baseUpsert(nextRecord);
          if (isLearningRecord(payload)) {
            await overlay.upsert(payload);
            return payload;
          }
        } catch {
          // Keep the overlay write even when the legacy store rejects the richer record shape.
        }
      }
      return nextRecord;
    },
    async list(query = {}) {
      const [baseRecords, overlayRecords] = await Promise.all([
        readBaseRecords(store, query),
        overlay.list(query)
      ]);
      return mergeRecords(baseRecords, overlayRecords, query);
    },
    async appendEvent(event) {
      await overlay.appendEvent(event);
      const baseAppendEvent = (store as { appendEvent?: (event: unknown) => Promise<void> }).appendEvent;
      if (typeof baseAppendEvent === "function") {
        try {
          await baseAppendEvent(event);
          return;
        } catch {
          // Preserve the event in the overlay even if the base store cannot persist workflow events.
        }
      }
      if (typeof baseUpsert === "function") {
        const record = (await overlay.get(event.recordId)) ?? await readBaseRecord(store, event.recordId);
        if (record) {
          const nextRecord = withWorkflowShadow(record, [...readWorkflowShadow(record), event]);
          await overlay.upsert(nextRecord);
          try {
            await baseUpsert(nextRecord);
          } catch {
            // Preserve the event in the overlay even if the legacy store rejects the richer record shape.
          }
        }
      }
    },
    async listEvents(query = {}) {
      const [baseEvents, overlayEvents] = await Promise.all([
        readBaseEvents(store, query),
        overlay.listEvents(query)
      ]);
      const shadowEvents = await readShadowEventsFromBase(store, query);
      return mergeEvents(mergeEvents(baseEvents, shadowEvents, query), overlayEvents, query);
    }
  };

  compatibilityStoreCache.set(store, compatible);
  return compatible;
}
