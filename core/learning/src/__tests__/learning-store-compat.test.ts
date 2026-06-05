import { describe, expect, it } from "vitest";

import {
  ensureOperationalLearningStore,
  type LearningStore
} from "../index.js";
import type {
  LearningRecord,
  LearningWorkflowEvent
} from "../learning-types.js";

const NOW = "2026-04-20T12:00:00.000Z";

function createRecord(id: string): LearningRecord {
  return {
    id,
    kind: "learning",
    title: `Learning ${id}`,
    summary: `Summary ${id}`,
    status: "captured",
    approval: {
      mode: "none",
      status: "not_required"
    },
    ownership: {
      primary: {
        kind: "task",
        id: "task_1"
      },
      taskId: "task_1",
      sessionId: "session_1",
      workspaceId: "workspace_main",
      timelineEventIds: []
    },
    author: {
      kind: "platform",
      id: "engram-platform"
    },
    tags: ["coding"],
    evidence: {
      timelineEventIds: [],
      artifactIds: [],
      executionRunIds: [],
      memoryRecordIds: [],
      relatedRecordIds: []
    },
    content: {
      statement: "Preserve the reusable coding pattern.",
      category: "execution",
      applicability: "workspace",
      confidence: 0.9,
      evidence: ["success"],
      recommendedActions: ["reuse"],
      invalidationSignals: []
    },
    createdAt: NOW,
    updatedAt: NOW,
    lastStatusChangeAt: NOW
  };
}

function createEvent(recordId: string): LearningWorkflowEvent {
  return {
    id: `event:${recordId}`,
    recordId,
    recordKind: "learning",
    eventType: "recorded",
    toStatus: "captured",
    approvalStatus: "not_required",
    ownership: {
      primary: {
        kind: "task",
        id: "task_1"
      },
      taskId: "task_1",
      sessionId: "session_1",
      workspaceId: "workspace_main",
      timelineEventIds: []
    },
    createdAt: NOW
  };
}

describe("learning store compatibility", () => {
  it("adds operational writeback on top of partial legacy stores", async () => {
    const partialStore = {
      async list() {
        return [
          {
            id: "legacy_raw_only",
            title: "Legacy Raw Only"
          }
        ];
      },
      async get() {
        return undefined;
      }
    };

    const store = ensureOperationalLearningStore(partialStore) as LearningStore;
    const record = createRecord("learning_overlay");
    const event = createEvent(record.id);

    await store.upsert(record);
    await store.appendEvent(event);

    const fetched = await store.get(record.id);
    const listed = await store.list({
      taskId: "task_1"
    });
    const events = await store.listEvents({
      recordId: record.id
    });

    expect(fetched?.id).toBe(record.id);
    expect(listed.map((entry) => entry.id)).toEqual([record.id]);
    expect(events.map((entry) => entry.id)).toEqual([event.id]);
  });

  it("persists workflow-event shadow into legacy stores that only support record upserts", async () => {
    const persisted = new Map<string, LearningRecord>();
    const partialStore = {
      async get(id: string) {
        return persisted.get(id);
      },
      async list() {
        return [...persisted.values()];
      },
      async upsert(record: LearningRecord) {
        persisted.set(record.id, record);
        return record;
      }
    };

    const store = ensureOperationalLearningStore(partialStore) as LearningStore;
    const record = createRecord("learning_persisted_shadow");
    const event = createEvent(record.id);

    await store.upsert(record);
    await store.appendEvent(event);

    const baseRecord = persisted.get(record.id);
    const shadow = Array.isArray(baseRecord?.metadata?.platformLearningWorkflowEventShadow)
      ? baseRecord?.metadata?.platformLearningWorkflowEventShadow
      : [];

    expect(shadow).toHaveLength(1);
    expect((shadow[0] as { id?: string }).id).toBe(event.id);

    const events = await store.listEvents({
      recordId: record.id
    });
    expect(events.map((entry) => entry.id)).toEqual([event.id]);
  });
});
