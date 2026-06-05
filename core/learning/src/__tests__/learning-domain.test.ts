import { describe, expect, it } from "vitest";

import {
  createInMemoryLearningStore,
  createLearningDomain
} from "../index.js";

class FixedClock {
  constructor(private readonly value: string) {}

  now(): string {
    return this.value;
  }
}

class SequentialIds {
  private readonly counts = new Map<string, number>();

  next(prefix: string): string {
    const next = (this.counts.get(prefix) ?? 0) + 1;
    this.counts.set(prefix, next);
    return `${prefix}_${next}`;
  }
}

describe("LearningDomain", () => {
  it("captures a task-scoped learning record with task-completion evidence and persists a workflow event", async () => {
    const store = createInMemoryLearningStore();
    const domain = createLearningDomain({
      store,
      clock: new FixedClock("2026-04-20T09:00:00.000Z"),
      ids: new SequentialIds()
    });

    const record = await domain.captureLearning({
      title: "Platform-native learning summary for a completed task",
      summary: "Completed tasks should produce one reusable learning record for operator-facing surfaces.",
      ownership: {
        primary: {
          kind: "task",
          id: "task_learning_v1"
        },
        workspaceId: "workspace_main",
        sessionId: "session_learning_v1",
        threadId: "thread_learning_v1",
        taskId: "task_learning_v1",
        timelineEventIds: ["timeline_task_completed_1"]
      },
      author: {
        kind: "platform",
        id: "engram-platform",
        displayName: "Engram Platform"
      },
      tags: ["platform-native", "learning-domain", "v1"],
      evidence: {
        taskResultId: "task_result_learning_v1",
        executionRunIds: ["run_learning_v1"],
        artifactIds: ["artifact_learning_summary"],
        memoryRecordIds: ["memory_learning_seed"],
        timelineEventIds: ["timeline_task_completed_1"]
      },
      content: {
        statement: "Completed tasks should persist a task-linked learning record that operators can later inspect.",
        category: "domain",
        applicability: "task",
        confidence: 0.84,
        evidence: [
          "task_completed timeline event",
          "task result summary"
        ],
        recommendedActions: [
          "Expose the captured learning summary in gateway operator views."
        ],
        invalidationSignals: [
          "Task completion finished without a persisted learning record."
        ]
      }
    });

    expect(record).toMatchObject({
      id: "learning_record_1",
      kind: "learning",
      status: "captured",
      title: "Platform-native learning summary for a completed task",
      summary: "Completed tasks should produce one reusable learning record for operator-facing surfaces.",
      ownership: {
        primary: {
          kind: "task",
          id: "task_learning_v1"
        },
        workspaceId: "workspace_main",
        sessionId: "session_learning_v1",
        threadId: "thread_learning_v1",
        taskId: "task_learning_v1",
        timelineEventIds: ["timeline_task_completed_1"]
      },
      evidence: {
        taskResultId: "task_result_learning_v1",
        executionRunIds: ["run_learning_v1"],
        artifactIds: ["artifact_learning_summary"],
        memoryRecordIds: ["memory_learning_seed"],
        timelineEventIds: ["timeline_task_completed_1"]
      }
    });

    const taskRecords = await domain.listRecords({
      taskId: "task_learning_v1"
    });
    expect(taskRecords).toHaveLength(1);
    expect(taskRecords[0]?.id).toBe(record.id);

    const sessionRecords = await domain.listRecords({
      sessionId: "session_learning_v1"
    });
    expect(sessionRecords.map((entry) => entry.id)).toEqual([record.id]);

    const workflowEvents = await domain.listWorkflowEvents({
      recordId: record.id
    });
    expect(workflowEvents).toHaveLength(1);
    expect(workflowEvents[0]).toMatchObject({
      id: "learning_event_1",
      recordId: record.id,
      recordKind: "learning",
      eventType: "recorded",
      toStatus: "captured",
      approvalStatus: "not_required",
      ownership: {
        taskId: "task_learning_v1",
        workspaceId: "workspace_main",
        sessionId: "session_learning_v1"
      }
    });
  });
});
