import { describe, expect, it, vi } from "vitest";

import type { TaskTimelineEvent } from "@engram/core-sessions";
import type { SessionContext, TaskState } from "@engram/shared-types";
import { createRoutingDecision } from "@engram/core-routing";

import {
  attachLearningToTask,
  buildLearningRecord,
  persistLearningRecord
} from "../platform-learning.js";

const NOW = "2026-04-20T10:00:00.000Z";

function createSession(): SessionContext {
  return {
    id: "session_learning_v1",
    threadId: "thread_learning_v1",
    workspaceId: "workspace_main",
    userId: "user_learning_v1",
    source: "gateway",
    memoryScopeOrder: ["task", "session", "workspace", "user"],
    approvalMode: "inherit",
    createdAt: NOW,
    updatedAt: NOW
  };
}

function createTask(session: SessionContext): TaskState {
  return {
    id: "task_learning_v1",
    sessionId: session.id,
    threadId: session.threadId,
    taskType: "analysis",
    title: "Learning summary capture task",
    status: "completed",
    priority: "normal",
    request: {
      id: "task_learning_v1",
      sessionId: session.id,
      threadId: session.threadId,
      taskTypeHint: "analysis",
      priority: "normal",
      title: "Learning summary capture task",
      instruction: "Summarize the completed task as a reusable learning.",
      objective: "Capture one platform-native learning record after task completion.",
      requester: {
        source: "user",
        ...(session.userId ? { userId: session.userId } : {})
      },
      workspace: {
        ...(session.workspaceId ? { workspaceId: session.workspaceId } : {})
      },
      inputArtifactIds: [],
      createdAt: NOW
    },
    routing: createRoutingDecision("analysis"),
    plan: {
      id: "plan_learning_v1",
      taskId: "task_learning_v1",
      status: "completed",
      mode: "planner",
      steps: [
        {
          id: "step_1",
          title: "Analyze task outcome",
          kind: "analysis",
          status: "completed",
          dependsOn: [],
          completedAt: NOW
        },
        {
          id: "step_2",
          title: "Summarize reusable learning",
          kind: "review",
          status: "completed",
          dependsOn: ["step_1"],
          completedAt: NOW
        }
      ],
      version: 1,
      createdAt: NOW,
      updatedAt: NOW
    },
    artifactIds: ["artifact_learning_summary"],
    executionRuns: [],
    result: {
      id: "task_result_learning_v1",
      taskId: "task_learning_v1",
      status: "success",
      summary: "The task completed successfully and produced one reusable learning summary.",
      finalResponse: "The reusable pattern is ready for operator/admin learning surfaces.",
      artifactIds: ["artifact_learning_summary"],
      executionRunIds: ["planner:task_learning_v1"],
      memoryRecordIds: ["memory_learning_seed"],
      completedAt: NOW
    },
    createdAt: NOW,
    updatedAt: NOW,
    startedAt: NOW,
    completedAt: NOW,
    ...(session.workspaceId ? { workspaceId: session.workspaceId } : {})
  };
}

function createTimeline(task: TaskState): TaskTimelineEvent[] {
  return [
    {
      id: "timeline_planner_completed",
      taskId: task.id,
      sessionId: task.sessionId,
      ...(task.threadId ? { threadId: task.threadId } : {}),
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      eventType: "planner_completed",
      message: "Planner completed for learning summary capture task.",
      createdAt: NOW
    },
    {
      id: "timeline_memory_persisted",
      taskId: task.id,
      sessionId: task.sessionId,
      ...(task.threadId ? { threadId: task.threadId } : {}),
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      eventType: "memory_persisted",
      message: "Persisted 1 memory-backed record for the task.",
      createdAt: NOW
    },
    {
      id: "timeline_task_completed",
      taskId: task.id,
      sessionId: task.sessionId,
      ...(task.threadId ? { threadId: task.threadId } : {}),
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      eventType: "task_completed",
      message: "Task completed with status success.",
      createdAt: NOW
    }
  ];
}

describe("platform learning", () => {
  it("builds, persists, and attaches a task-completion learning record", async () => {
    const session = createSession();
    const task = createTask(session);
    const learningRecord = buildLearningRecord({
      task,
      session,
      timeline: createTimeline(task),
      crystallization: {
        attempted: true,
        crystallized: false,
        reason: "Not enough repeated successful executions yet."
      },
      generatedAt: NOW
    });

    expect(learningRecord).toMatchObject({
      id: "learning:task_learning_v1",
      kind: "reflection",
      ownership: {
        primary: {
          kind: "task",
          id: task.id
        },
        taskId: task.id,
        sessionId: session.id,
        workspaceId: session.workspaceId
      },
      approval: {
        mode: "none",
        status: "not_required"
      },
      content: {
        summary: "The task completed successfully and produced one reusable learning summary.",
        whatWorked: expect.arrayContaining([
          "Planner produced 2 step(s).",
          "Captured 1 artifact(s).",
          "Persisted 1 memory-backed record(s)."
        ]),
        whatFailed: [
          "Skill crystallization skipped: Not enough repeated successful executions yet.."
        ]
      },
      evidence: {
        taskResultId: "task_result_learning_v1",
        artifactIds: ["artifact_learning_summary"],
        memoryRecordIds: ["memory_learning_seed"],
        timelineEventIds: [
          "timeline_planner_completed",
          "timeline_memory_persisted",
          "timeline_task_completed"
        ]
      }
    });

    const store = {
      get: vi.fn().mockResolvedValue(undefined),
      upsert: vi.fn().mockResolvedValue({
        ...learningRecord
      }),
      list: vi.fn().mockResolvedValue([]),
      appendEvent: vi.fn().mockResolvedValue(undefined),
      listEvents: vi.fn().mockResolvedValue([])
    };
    const persistence = await persistLearningRecord(store, learningRecord);

    expect(store.upsert).toHaveBeenCalledWith(learningRecord);
    expect(persistence).toEqual({
      mode: "learning_store",
      recordId: learningRecord.id,
      status: "created"
    });

    attachLearningToTask(task, learningRecord, persistence);

    expect(task.result?.outputs).toMatchObject({
      platformLearning: {
        record: {
          id: learningRecord.id,
          kind: "reflection",
          ownership: {
            taskId: task.id,
            sessionId: session.id
          }
        },
        persistence: {
          mode: "learning_store",
          recordId: learningRecord.id,
          status: "created"
        }
      }
    });
    expect(task.metadata).toMatchObject({
      platformLearning: {
        schemaVersion: "platform_learning_v1",
        recordId: learningRecord.id,
        recordKind: "reflection",
        taskId: task.id,
        sessionId: session.id,
        workspaceId: session.workspaceId,
        status: "captured",
        approvalStatus: "not_required",
        persistenceMode: "learning_store",
        persistenceStatus: "created",
        crystallized: false
      }
    });
  });
});
