import type {
  LearningDecisionInput,
  LearningRecord,
  LearningRecordQuery,
  LearningWriteResult
} from "./learning-record.js";

export interface LegacyLearningStore {
  get(id: string): Promise<LearningRecord | undefined>;
  upsert(record: LearningRecord): Promise<LearningWriteResult>;
  list(query?: LearningRecordQuery): Promise<LearningRecord[]>;
  listByTask(taskId: string): Promise<LearningRecord[]>;
  listBySession(sessionId: string): Promise<LearningRecord[]>;
  decide(input: LearningDecisionInput): Promise<LearningRecord | undefined>;
}

function applyLimit<T>(items: T[], limit: number | undefined): T[] {
  return typeof limit === "number" && limit >= 0 ? items.slice(0, limit) : items;
}

function matchesRecordQuery(record: LearningRecord, query: LearningRecordQuery): boolean {
  if (query.taskId && record.ownership.taskId !== query.taskId) {
    return false;
  }

  if (query.sessionId && record.ownership.sessionId !== query.sessionId) {
    return false;
  }

  if (query.threadId && record.ownership.threadId !== query.threadId) {
    return false;
  }

  if (query.workspaceId && record.ownership.workspaceId !== query.workspaceId) {
    return false;
  }

  if (query.status && record.status !== query.status) {
    return false;
  }

  if (query.statuses && query.statuses.length > 0 && !query.statuses.includes(record.status)) {
    return false;
  }

  if (query.approvalStatus && record.approval.status !== query.approvalStatus) {
    return false;
  }

  if (
    query.approvalStatuses &&
    query.approvalStatuses.length > 0 &&
    !query.approvalStatuses.includes(record.approval.status)
  ) {
    return false;
  }

  return true;
}

export function createLegacyInMemoryLearningStore(
  initialRecords: LearningRecord[] = []
): LegacyLearningStore {
  const records = new Map<string, LearningRecord>();
  for (const record of initialRecords) {
    records.set(record.id, record);
  }

  return {
    async get(id) {
      return records.get(id);
    },
    async upsert(record) {
      const existing = records.get(record.id);
      records.set(record.id, record);

      if (!existing) {
        return {
          recordId: record.id,
          status: "created"
        };
      }

      const previous = JSON.stringify(existing);
      const next = JSON.stringify(record);
      return {
        recordId: record.id,
        status: previous === next ? "noop" : "updated"
      };
    },
    async list(query = {}) {
      const ordered = [...records.values()].sort((left, right) =>
        right.updatedAt.localeCompare(left.updatedAt)
      );
      return applyLimit(
        ordered.filter((record) => matchesRecordQuery(record, query)),
        query.limit
      );
    },
    async listByTask(taskId) {
      return this.list({
        taskId
      });
    },
    async listBySession(sessionId) {
      return this.list({
        sessionId
      });
    },
    async decide(input) {
      const existing = records.get(input.recordId);
      if (!existing) {
        return undefined;
      }

      const next: LearningRecord = {
        ...existing,
        status: input.status === "approved" ? "approved" : "rejected",
        approval: {
          mode: existing.approval.mode === "none" ? "operator_review" : existing.approval.mode,
          status: input.status,
          decidedAt: input.decidedAt,
          ...(input.decidedBy ? { decidedBy: input.decidedBy } : {}),
          ...(input.reason ? { reason: input.reason } : {})
        },
        updatedAt: input.decidedAt
      };
      records.set(next.id, next);
      return next;
    }
  };
}
