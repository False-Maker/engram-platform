import type {
  LearningRecord,
  LearningRecordQuery,
  LearningWorkflowEvent,
  LearningWorkflowEventQuery
} from "./learning-types.js";
import type { LearningStore } from "./learning-store.js";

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

function matchesRecord(record: LearningRecord, query: LearningRecordQuery): boolean {
  if (query.ids && query.ids.length > 0 && !query.ids.includes(record.id)) {
    return false;
  }

  if (query.kinds && query.kinds.length > 0 && !query.kinds.includes(record.kind)) {
    return false;
  }

  if (query.statuses && query.statuses.length > 0 && !query.statuses.includes(record.status)) {
    return false;
  }

  if (
    query.approvalStatuses &&
    query.approvalStatuses.length > 0 &&
    !query.approvalStatuses.includes(record.approval.status)
  ) {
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
    query.timelineEventId &&
    !record.ownership.timelineEventIds.includes(query.timelineEventId) &&
    !record.evidence.timelineEventIds.includes(query.timelineEventId)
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

function matchesEvent(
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

function applyLimit<T>(items: T[], limit: number | undefined): T[] {
  return typeof limit === "number" && limit >= 0
    ? items.slice(0, limit)
    : items;
}

export class InMemoryLearningStore implements LearningStore {
  private readonly records = new Map<string, LearningRecord>();
  private readonly events: LearningWorkflowEvent[] = [];

  async get(id: string): Promise<LearningRecord | undefined> {
    return this.records.get(id);
  }

  async upsert(record: LearningRecord): Promise<LearningRecord> {
    this.records.set(record.id, record);
    return record;
  }

  async list(query: LearningRecordQuery = {}): Promise<LearningRecord[]> {
    const matches = [...this.records.values()].filter((record) => matchesRecord(record, query));
    return applyLimit(matches, query.limit);
  }

  async appendEvent(event: LearningWorkflowEvent): Promise<void> {
    this.events.push(event);
  }

  async listEvents(query: LearningWorkflowEventQuery = {}): Promise<LearningWorkflowEvent[]> {
    const matches = this.events.filter((event) => matchesEvent(event, query));
    return applyLimit(matches, query.limit);
  }
}

export function createInMemoryLearningStore(): LearningStore {
  return new InMemoryLearningStore();
}
